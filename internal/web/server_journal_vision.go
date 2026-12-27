package web

import (
	"errors"
	"net/http"
	"strconv"

	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
	"langschool/internal/journalvision"
)

func (s *Server) handleJournalRecognize(w http.ResponseWriter, r *http.Request) {
	s.handleJournalImages(w, r, false)
}
func (s *Server) handleJournalPhotoRetry(w http.ResponseWriter, r *http.Request) {
	s.handleJournalImages(w, r, true)
}

func (s *Server) handleJournalImages(w http.ResponseWriter, r *http.Request, retry bool) {
	w.Header().Set("Cache-Control", "no-store")
	r.Body = http.MaxBytesReader(w, r.Body, journalvision.MaxTotalBytes+(128<<10))
	defer r.Body.Close()
	err := r.ParseMultipartForm(2 << 20)
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			writeVisionError(w, journalvision.ErrLimit)
		} else {
			writeVisionError(w, journalvision.ErrImage)
		}
		return
	}
	form := r.MultipartForm
	files := form.File["images"]
	if len(form.File) != 1 || len(files) == 0 || len(files) > journalvision.MaxImages || (retry && len(files) != 1) {
		writeVisionError(w, journalvision.ErrLimit)
		return
	}
	var total int64
	for _, file := range files {
		total += file.Size
		if file.Size <= 0 || file.Size > journalvision.MaxImageBytes || total > journalvision.MaxTotalBytes {
			writeVisionError(w, journalvision.ErrLimit)
			return
		}
	}
	integer := func(key string) (int, error) {
		values := form.Value[key]
		if len(values) != 1 {
			return 0, journalvision.ErrCorrection
		}
		return strconv.Atoi(values[0])
	}
	var metadata journalimport.Metadata
	var revision int
	if retry {
		revision, err = integer("revision")
		if err != nil || revision <= 0 {
			writeVisionError(w, journalvision.ErrCorrection)
			return
		}
	} else {
		teacher, teacherErr := integer("teacherId")
		year, yearErr := integer("year")
		month, monthErr := integer("month")
		if teacherErr != nil || teacher <= 0 {
			writeJournalError(w, journalimport.ErrInvalidTeacher)
			return
		}
		if yearErr != nil || monthErr != nil || !journalimport.ValidPeriod(year, month) {
			writeJournalError(w, journalimport.ErrInvalidPeriod)
			return
		}
		metadata = journalimport.Metadata{TeacherID: teacher, Year: year, Month: month}
	}
	images := make([]journalvision.Image, 0, len(files))
	for _, header := range files {
		file, err := header.Open()
		if err != nil {
			writeVisionError(w, journalvision.ErrImage)
			return
		}
		image, err := journalvision.ReadImage(file, header.Filename)
		file.Close()
		if err != nil {
			writeVisionError(w, err)
			return
		}
		images = append(images, image)
	}
	var session *journalvision.Session
	if retry {
		session, err = s.svc.JournalRetryPhoto(r.Context(), r.PathValue("id"), revision, images[0])
	} else {
		session, err = s.svc.JournalRecognize(r.Context(), metadata, images)
	}
	if err != nil {
		writeVisionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, session)
}
func (s *Server) handleJournalPhotoSession(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	session, err := s.svc.JournalPhotoSession(r.Context(), r.PathValue("id"))
	if err != nil {
		writeVisionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, session)
}
func (s *Server) handleJournalPhotoReview(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request journalvision.ReviewRequest
	if !decodeJournalReview(w, r, 12<<20, &request) {
		return
	}
	session, err := s.svc.JournalPhotoReview(r.Context(), r.PathValue("id"), request)
	if err != nil {
		writeVisionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, session)
}
func (s *Server) handleJournalPhotoCancel(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct{}
	if !decodeJournalReview(w, r, 1024, &request) {
		return
	}
	err := s.svc.JournalPhotoCancel(r.Context(), r.PathValue("id"))
	if err != nil {
		writeVisionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
func (s *Server) handleJournalPhotoRematch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct {
		Revision  int                    `json:"revision"`
		Decisions journalmatch.Decisions `json:"decisions"`
	}
	if !decodeJournalReview(w, r, 4<<20, &request) {
		return
	}
	result, err := s.svc.JournalPhotoRematch(r.Context(), r.PathValue("id"), request.Revision, request.Decisions)
	if err != nil {
		writeVisionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}
func (s *Server) handleJournalPhotoPrepare(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct {
		Revision int                         `json:"revision"`
		Review   journalapply.PrepareRequest `json:"review"`
	}
	if !decodeJournalReview(w, r, 4<<20, &request) {
		return
	}
	result, err := s.svc.JournalPhotoPrepare(r.Context(), r.PathValue("id"), request.Revision, request.Review)
	if err != nil {
		writeVisionError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func writeVisionError(w http.ResponseWriter, err error) {
	status := http.StatusBadRequest
	switch {
	case errors.Is(err, journalvision.ErrDisabled):
		status = http.StatusServiceUnavailable
	case errors.Is(err, journalvision.ErrSession):
		status = http.StatusGone
	case errors.Is(err, journalvision.ErrBusy), errors.Is(err, journalvision.ErrRevision):
		status = http.StatusConflict
	case errors.Is(err, journalvision.ErrLimit):
		status = http.StatusRequestEntityTooLarge
	case errors.Is(err, journalvision.ErrImage), errors.Is(err, journalvision.ErrDuplicate), errors.Is(err, journalvision.ErrCorrection), errors.Is(err, journalvision.ErrIncomplete):
	default:
		writeJournalError(w, err)
		return
	}
	writeJSON(w, status, map[string]string{"error": err.Error(), "code": journalvision.ErrorCode(err)})
}
