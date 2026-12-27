package invoice

import (
	"context"
	"errors"
	"math"

	"langschool/ent"
	"langschool/ent/enrollment"
	"langschool/internal/money"
)

var ErrDraftAmountOutOfRange = errors.New("draft invoice amount exceeds the supported range")

// DraftLine is the billing calculation independently of any database write.
type DraftLine struct {
	EnrollmentID   int     `json:"enrollmentId"`
	Description    string  `json:"description"`
	Qty            float64 `json:"qty"`
	UnitPriceCents int64   `json:"unitPriceCents"`
	AmountCents    int64   `json:"amountCents"`
}

type DraftCalculation struct {
	Lines      []DraftLine `json:"lines"`
	TotalCents int64       `json:"totalCents"`
}

// CalculateStudentDraft is shared by ordinary draft generation and confirmed
// journal preparation. Overrides replace monthly quantities by course ID; they
// do not write attendance or change any enrollment billing settings.
func (s *Service) CalculateStudentDraft(ctx context.Context, studentID, y, m int, overrides map[int]float64) (DraftCalculation, error) {
	result := DraftCalculation{Lines: []DraftLine{}}
	ens, err := s.db.Enrollment.Query().Where(enrollment.StudentIDEQ(studentID)).Order(ent.Asc(enrollment.FieldID)).All(ctx)
	if err != nil {
		return result, err
	}
	var materialsEnrollment, fallbackMaterialsEnrollment *ent.Enrollment
	hasLessons := false
	for _, en := range ens {
		lp, _, err := s.resolvePrices(ctx, en, y, m)
		if err != nil {
			return result, err
		}
		held, overridden := overrides[en.CourseID]
		if !overridden {
			held, err = s.subscriptionLessonsHeld(ctx, en.StudentID, en.CourseID, y, m)
			if err != nil {
				return result, err
			}
		}
		if held > 0 {
			hasLessons = true
		}
		if en.ChargeMaterials {
			if fallbackMaterialsEnrollment == nil {
				fallbackMaterialsEnrollment = en
			}
			if held > 0 && materialsEnrollment == nil {
				materialsEnrollment = en
			}
		}
		if held <= 0 {
			continue
		}
		unitPrice := lp
		switch en.BillingMode {
		case BillingPerLesson:
		case BillingSubscription:
			if en.SubscriptionLessonPriceCents >= 0 {
				unitPrice = en.SubscriptionLessonPriceCents
			}
		default:
			continue
		}
		rounded := math.Round(held * float64(unitPrice))
		if math.IsNaN(rounded) || rounded >= float64(math.MaxInt64) || rounded < float64(math.MinInt64) {
			return result, ErrDraftAmountOutOfRange
		}
		amount := money.MulFloatToCents(held, unitPrice)
		if en.BillingMode == BillingPerLesson && amount <= 0 {
			continue
		}
		if (amount > 0 && result.TotalCents > math.MaxInt64-amount) ||
			(amount < 0 && result.TotalCents < math.MinInt64-amount) {
			return result, ErrDraftAmountOutOfRange
		}
		c, err := s.db.Course.Get(ctx, en.CourseID)
		if err != nil {
			return result, err
		}
		result.Lines = append(result.Lines, DraftLine{
			EnrollmentID: en.ID, Description: buildCourseLineDescription(c.Name), Qty: held,
			UnitPriceCents: unitPrice, AmountCents: amount,
		})
		result.TotalCents += amount
	}
	if materialsEnrollment == nil {
		materialsEnrollment = fallbackMaterialsEnrollment
	}
	if materialsEnrollment != nil && hasLessons {
		if result.TotalCents > math.MaxInt64-materialsLineAmountCents {
			return result, ErrDraftAmountOutOfRange
		}
		result.Lines = append(result.Lines, DraftLine{
			EnrollmentID: materialsEnrollment.ID, Description: materialsLineDescription,
			Qty: 1, UnitPriceCents: materialsLineAmountCents, AmountCents: materialsLineAmountCents,
		})
		result.TotalCents += materialsLineAmountCents
	}
	return result, nil
}

func (s *Service) createDraftLine(ctx context.Context, invoiceID int, line DraftLine) error {
	_, err := s.db.InvoiceLine.Create().SetInvoiceID(invoiceID).SetEnrollmentID(line.EnrollmentID).
		SetDescription(line.Description).SetQty(line.Qty).SetUnitPriceCents(line.UnitPriceCents).SetAmountCents(line.AmountCents).Save(ctx)
	return err
}
