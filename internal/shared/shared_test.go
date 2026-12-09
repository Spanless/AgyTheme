package shared

import (
	"os"
	"path/filepath"
	"testing"
)

func TestValidateTrashTargetRejectsProtectedPaths(t *testing.T) {
	if _, err := ValidateTrashTarget(""); err == nil {
		t.Fatal("empty path must be rejected")
	}
	if _, err := ValidateTrashTarget(string(filepath.Separator)); err == nil {
		t.Fatal("root path must be rejected")
	}
	if home, err := os.UserHomeDir(); err == nil && home != "" {
		if _, err := ValidateTrashTarget(home); err == nil {
			t.Fatalf("home directory %q must be rejected", home)
		}
		if parent := filepath.Dir(filepath.Clean(home)); parent != "" && parent != filepath.Clean(home) {
			if _, err := ValidateTrashTarget(parent); err == nil {
				t.Fatalf("home parent directory %q must be rejected", parent)
			}
		}
	}
	if tmp := os.TempDir(); tmp != "" {
		if _, err := ValidateTrashTarget(tmp); err == nil {
			t.Fatalf("system temp root %q must be rejected", tmp)
		}
	}
	if err := MoveToTrash(filepath.Join(t.TempDir(), "does-not-exist")); err != nil {
		t.Fatalf("MoveToTrash on missing path should be idempotent, got %v", err)
	}
}
