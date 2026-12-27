package attendance

import (
	"context"
	"errors"
	"math"

	"langschool/ent"
	"langschool/ent/enrollment"
	"langschool/internal/validation"
)

// InvoiceLocked shares the exact lock policy used by manual attendance edits.
func InvoiceLocked(status string) bool { return lockReason(0, 0, status) }

type JournalQuantity struct {
	StudentID int
	CourseID  int
	Hours     float64
}

// WriteJournalQuantities applies reviewed replacements in a caller-owned
// transaction. The caller subsequently rebuilds each affected draft once in
// the same transaction. Unlike ordinary manual edits, journal imports require
// active enrollment even when a historical attendance record already exists.
func WriteJournalQuantities(ctx context.Context, tx *ent.Tx, year, month int, changes []JournalQuantity) error {
	if tx == nil {
		return errors.New("journal attendance transaction is required")
	}
	store := New(tx.Client())
	for _, change := range changes {
		if math.IsNaN(change.Hours) || math.IsInf(change.Hours, 0) || validation.ValidateQuarterHours(change.Hours) != nil {
			return errors.New("invalid journal attendance quantity")
		}
		exists, err := tx.Enrollment.Query().Where(enrollment.StudentIDEQ(change.StudentID), enrollment.CourseIDEQ(change.CourseID), enrollment.IsActiveEQ(true)).Exist(ctx)
		if err != nil {
			return err
		}
		if !exists {
			return errors.New("active enrollment is required for journal attendance")
		}
		if err := store.writeAttendanceInStore(ctx, change.StudentID, change.CourseID, year, month, change.Hours); err != nil {
			return err
		}
	}
	return nil
}
