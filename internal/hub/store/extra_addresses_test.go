package store

import (
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/xjetry/heron/internal/clock"
)

// schemaV60 冻结 v60 的完整 DDL：v59 加上 node.extra_addresses，并按这一列重建节点资料版本的更新触发器。
var schemaV60 = append(append(slices.Clone(schemaV59), migrationV60Config...), migrationV60Trigger...)

// removeV60Config 把当前配置库或快照退回 v59 的 node 结构，供从旧版本起步的迁移与恢复测试使用。
func removeV60Config(t *testing.T, db *sql.DB) {
	t.Helper()
	if _, err := db.Exec("ALTER TABLE node DROP COLUMN extra_addresses"); err != nil {
		t.Fatal(err)
	}
}

// v59 的行迁上来没有附加地址；迁移重建的触发器随即生效，改这一列推进节点资料版本。
func TestMigrationFromV59AddsExtraAddresses(t *testing.T) {
	t.Parallel()
	s := migrateFrom(t, 59, func(t *testing.T, db *sql.DB) {
		if _, err := db.Exec("INSERT INTO node (id, name, token_hash, created_at) VALUES (7, 'kept', x'01', 1)"); err != nil {
			t.Fatal(err)
		}
	})
	n, err := s.GetNode(t.Context(), 7)
	if err != nil {
		t.Fatal(err)
	}
	if n.ExtraAddresses != nil {
		t.Fatalf("extra addresses after migration = %v, want none", n.ExtraAddresses)
	}
	before := revisionOf(t, s)
	mustExec(t, s, `UPDATE node SET extra_addresses = '[{"address":"203.0.113.7","note":""}]' WHERE id = 7`)
	if after := revisionOf(t, s); after == before {
		t.Fatal("changing extra_addresses after the migration did not bump the node list revision")
	}
}

func extraEdit(list ...ExtraAddress) NodeEdit {
	return NodeEdit{Name: "n", TrafficResetDay: 1, ExtraAddresses: list}
}

// 写入口整体替换附加地址：存规范形、保留顺序与备注，私网地址也接受；不合法的一组整次拒绝并点名下标与字段，库里保留
// 原值；空列表即清空。
func TestUpdateNodeExtraAddresses(t *testing.T) {
	t.Parallel()
	s, _ := open(t)
	id, _, err := s.CreateNode(t.Context(), NewNode{Name: "n"}, hash(1))
	if err != nil {
		t.Fatal(err)
	}
	read := func() []ExtraAddress {
		t.Helper()
		n, err := s.GetNode(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		return n.ExtraAddresses
	}
	if got := read(); got != nil {
		t.Fatalf("new node has extra addresses %v", got)
	}
	if _, err := s.UpdateNode(t.Context(), id, extraEdit(
		ExtraAddress{Address: "203.0.113.7", Note: "电信入口"},
		ExtraAddress{Address: "2001:DB8:0:0:0:0:0:7", Note: "联通 v6"},
		ExtraAddress{Address: "10.0.0.5"},
	)); err != nil {
		t.Fatal(err)
	}
	want := []ExtraAddress{{"203.0.113.7", "电信入口"}, {"2001:db8::7", "联通 v6"}, {"10.0.0.5", ""}}
	if got := read(); !slices.Equal(got, want) {
		t.Fatalf("stored extra addresses = %v, want %v", got, want)
	}
	many := make([]ExtraAddress, MaxExtraAddresses+1)
	for i := range many {
		many[i] = ExtraAddress{Address: fmt.Sprintf("203.0.113.%d", i+1)}
	}
	for _, tc := range []struct {
		name string
		list []ExtraAddress
		want string
	}{
		{"not_an_address", []ExtraAddress{{Address: "example.com"}}, `extra_addresses[0].address: must be an IPv4 or IPv6 address`},
		{"empty_address", []ExtraAddress{{Address: "203.0.113.7"}, {Note: "x"}}, `extra_addresses[1].address: `},
		{"zone", []ExtraAddress{{Address: "fe80::1%eth0"}}, `got "fe80::1%eth0"`},
		{"mapped", []ExtraAddress{{Address: "::ffff:203.0.113.7"}}, `extra_addresses[0].address: `},
		{"unspecified", []ExtraAddress{{Address: "0.0.0.0"}}, `extra_addresses[0].address: `},
		{"surrounding_space", []ExtraAddress{{Address: " 203.0.113.7"}}, `extra_addresses[0].address: `},
		{"duplicate", []ExtraAddress{{Address: "2001:db8::7"}, {Address: "2001:db8:0::7"}}, `extra_addresses[1].address: duplicates extra_addresses[0] (2001:db8::7)`},
		{"note_newline", []ExtraAddress{{Address: "203.0.113.7", Note: "a\nb"}}, `extra_addresses[0].note: must be a single line`},
		{"note_untrimmed", []ExtraAddress{{Address: "203.0.113.7", Note: " a"}}, `extra_addresses[0].note: must be a single line`},
		{"note_too_long", []ExtraAddress{{Address: "203.0.113.7", Note: strings.Repeat("口", MaxExtraAddressNoteRunes+1)}}, `extra_addresses[0].note: must be at most 64 characters; got 65`},
		{"too_many", many, `extra_addresses: at most 16 entries; got 17`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, err := s.UpdateNode(t.Context(), id, extraEdit(tc.list...))
			var extraErr ExtraAddressError
			if !errors.As(err, &extraErr) || !strings.Contains(extraErr.Error(), tc.want) {
				t.Fatalf("UpdateNode(%v) = %v, want ExtraAddressError containing %q", tc.list, err, tc.want)
			}
			if got := read(); !slices.Equal(got, want) {
				t.Fatalf("rejected edit changed extra addresses to %v", got)
			}
		})
	}
	full := many[:MaxExtraAddresses]
	full[0].Note = strings.Repeat("口", MaxExtraAddressNoteRunes)
	if _, err := s.UpdateNode(t.Context(), id, extraEdit(full...)); err != nil {
		t.Fatalf("the limits themselves are rejected: %v", err)
	}
	if got := read(); len(got) != MaxExtraAddresses {
		t.Fatalf("stored %d extra addresses, want %d", len(got), MaxExtraAddresses)
	}
	if _, err := s.UpdateNode(t.Context(), id, extraEdit()); err != nil {
		t.Fatal(err)
	}
	if got := read(); got != nil {
		t.Fatalf("clearing left %v", got)
	}
	var stored string
	if err := s.r.QueryRow("SELECT extra_addresses FROM node WHERE id = ?", id).Scan(&stored); err != nil || stored != "" {
		t.Fatalf("cleared column = %q (%v), want the empty string", stored, err)
	}
}

// 快照里的附加地址与写入口写出的一样受检：写入口写出的原文原样恢复；不是 JSON、地址不合法与非规范写法让恢复失败，不进库。
func TestExtraAddressesSnapshotRestore(t *testing.T) {
	t.Parallel()
	valid := `[{"address":"203.0.113.7","note":"电信入口"},{"address":"2001:db8::7","note":""}]`
	for _, tc := range []struct {
		name, value, err string
	}{
		{"valid", valid, ""},
		{"not_json", "203.0.113.7", "extra_addresses"},
		{"unknown_key", `[{"address":"203.0.113.7","note":"","x":1}]`, "extra_addresses"},
		{"bad_address", `[{"address":"example.com","note":""}]`, "extra_addresses[0].address"},
		{"not_canonical_address", `[{"address":"2001:db8:0::7","note":""}]`, "canonical"},
		{"not_canonical_encoding", `[ {"address":"203.0.113.7","note":""} ]`, "canonical"},
		{"empty_list", `[]`, "canonical"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			s, _ := open(t)
			id, _, err := s.CreateNode(t.Context(), NewNode{Name: "n"}, hash(1))
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.UpdateNode(t.Context(), id, extraEdit(ExtraAddress{"203.0.113.7", "电信入口"}, ExtraAddress{"2001:db8::7", ""})); err != nil {
				t.Fatal(err)
			}
			config := filepath.Join(t.TempDir(), "config.db")
			if err := s.SnapshotConfig(t.Context(), config); err != nil {
				t.Fatal(err)
			}
			db, err := sql.Open("sqlite", config)
			if err != nil {
				t.Fatal(err)
			}
			var written string
			if err := db.QueryRow("SELECT extra_addresses FROM node").Scan(&written); err != nil || written != valid {
				t.Fatalf("snapshot carries %q (%v), want %q", written, err, valid)
			}
			if _, err := db.Exec("UPDATE node SET extra_addresses = ?", tc.value); err != nil {
				t.Fatal(err)
			}
			if err := db.Close(); err != nil {
				t.Fatal(err)
			}
			target := filepath.Join(t.TempDir(), "restored.db")
			_, err = Restore(t.Context(), target, config, "", "", time.Now(), slog.Default())
			if tc.err != "" {
				if err == nil || !strings.Contains(err.Error(), tc.err) {
					t.Fatalf("restore of extra_addresses=%q: %v, want an error mentioning %q", tc.value, err, tc.err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			restored, err := Open(target, clock.Real(), slog.Default(), RequireCurrentSchema)
			if err != nil {
				t.Fatal(err)
			}
			defer restored.Close()
			n, err := restored.GetNode(t.Context(), id)
			want := []ExtraAddress{{"203.0.113.7", "电信入口"}, {"2001:db8::7", ""}}
			if err != nil || !slices.Equal(n.ExtraAddresses, want) {
				t.Fatalf("restored extra addresses = %v (%v), want %v", n.ExtraAddresses, err, want)
			}
		})
	}
}
