package backend

import (
	"context"
	"time"

	auditsvc "langschool/internal/app/audit"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

func (s *Service) JournalRecognize(ctx context.Context, meta journalimport.Metadata, images []journalvision.Image) (*journalvision.Session, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	if !s.vision.Enabled() {
		return nil, journalvision.ErrDisabled
	}
	if !journalimport.ValidPeriod(meta.Year, meta.Month) {
		return nil, journalimport.ErrInvalidPeriod
	}
	if err = s.validateJournalTeacher(ctx, meta.TeacherID); err != nil {
		return nil, err
	}
	session, usage, err := s.vision.Recognize(ctx, actor.ID, meta, images)
	id := ""
	if session != nil {
		id = session.ID
	}
	s.recordVisionUsage(ctx, id, usage)
	return session, err
}

func (s *Service) JournalRetryPhoto(ctx context.Context, id string, revision int, image journalvision.Image) (*journalvision.Session, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	session, usage, err := s.vision.Retry(ctx, actor.ID, id, revision, image)
	s.recordVisionUsage(ctx, id, usage)
	return session, err
}

func (s *Service) recordVisionUsage(ctx context.Context, id string, usage journalimport.AIUsage) {
	if usage.Requests == 0 {
		return
	}
	// The request may have been canceled after the provider processed a page.
	// Keep a small usage audit independent of the client connection.
	auditCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	s.recordAudit(auditCtx, auditsvc.RecordEvent{EntityType: "journal_import", Action: "journal_import.recognize", Summary: "Journal photo recognition", After: struct {
		RecognitionID string                `json:"recognitionId"`
		Usage         journalimport.AIUsage `json:"usage"`
	}{id, usage}})
}

func (s *Service) JournalPhotoSession(ctx context.Context, id string) (*journalvision.Session, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	return s.vision.Get(actor.ID, id)
}
func (s *Service) JournalPhotoReview(ctx context.Context, id string, request journalvision.ReviewRequest) (*journalvision.Session, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	return s.vision.Review(actor.ID, id, request)
}
func (s *Service) JournalPhotoCancel(ctx context.Context, id string) error {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return err
	}
	return s.vision.Cancel(actor.ID, id)
}
func (s *Service) JournalPhotoRematch(ctx context.Context, id string, revision int, decisions journalmatch.Decisions) (*journalmatch.Result, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	preview, _, _, err := s.vision.Trusted(actor.ID, id, revision)
	if err != nil {
		return nil, err
	}
	if err = s.validateJournalTeacher(ctx, preview.TeacherID); err != nil {
		return nil, err
	}
	result, err := s.journalMatching(ctx, journalmatch.Request{Preview: *preview, Decisions: decisions})
	if err != nil {
		return nil, err
	}
	return &result, nil
}
func (s *Service) JournalPhotoPrepare(ctx context.Context, id string, revision int, request journalapply.PrepareRequest) (*journalapply.Review, error) {
	actor, err := journalAdmin(ctx)
	if err != nil {
		return nil, err
	}
	preview, source, fingerprint, err := s.vision.Trusted(actor.ID, id, revision)
	if err != nil {
		return nil, err
	}
	if request.SourceFingerprint != fingerprint {
		return nil, journalapply.ErrSourceChanged
	}
	return s.prepareTrustedJournal(ctx, actor, *preview, request, source)
}
