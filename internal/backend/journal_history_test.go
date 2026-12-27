package backend

import (
	"context"
	"errors"
	"strings"
	"testing"

	"langschool/internal/auth"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
)

func TestJournalReadServicesRequireAdministrator(t *testing.T) {
	// No runtime is needed: all service entry points must reject the caller
	// before they can inspect a workbook or read school records.
	svc := &Service{}
	ctx := context.Background()
	_, previewErr := svc.JournalImportPreview(ctx, strings.NewReader(""), journalimport.Metadata{})
	_, rematchErr := svc.JournalImportRematch(ctx, journalmatch.Request{})
	_, searchErr := svc.JournalImportStudentSearch(ctx, 1, "example", 0)
	_, listErr := svc.ListJournalHistory(ctx, JournalHistoryFilter{})
	_, detailErr := svc.GetJournalHistory(ctx, "example")
	for _, err := range []error{previewErr, rematchErr, searchErr, listErr, detailErr} {
		if !errors.Is(err, auth.ErrForbidden) {
			t.Fatalf("unauthenticated service call: %v", err)
		}
	}
}
