package web

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"

	"langschool/internal/app/invoice"
	"langschool/internal/journalapply"
	"langschool/internal/journalimport"
	"langschool/internal/journalmatch"
)

const journalRequestLimit = journalimport.MaxFileBytes + (64 << 10) // allow multipart headers and fields

func (s *Server) handleJournalImportPreview(w http.ResponseWriter, r *http.Request) {
	s.handleJournalUpload(w, r, false)
}

func (s *Server) handleJournalImportPrepare(w http.ResponseWriter, r *http.Request) {
	s.handleJournalUpload(w, r, true)
}

func (s *Server) handleJournalUpload(w http.ResponseWriter, r *http.Request, prepare bool) {
	w.Header().Set("Cache-Control", "no-store")
	limit := int64(journalRequestLimit)
	if prepare {
		limit += 4 << 20
	}
	r.Body = http.MaxBytesReader(w, r.Body, limit)
	err := r.ParseMultipartForm(journalimport.MaxFileBytes)
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll()
	}
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			writeJournalError(w, journalimport.ErrLimitExceeded)
		} else {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid multipart upload", "code": "invalidUpload"})
		}
		return
	}
	form := r.MultipartForm
	files := form.File["file"]
	if len(form.File) != 1 || len(files) != 1 || files[0].Size == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "one XLSX file is required", "code": "invalidUpload"})
		return
	}
	if files[0].Size > journalimport.MaxFileBytes {
		writeJournalError(w, journalimport.ErrLimitExceeded)
		return
	}
	parseInt := func(key string) (int, error) {
		values := form.Value[key]
		if len(values) != 1 {
			return 0, errors.New("one value required")
		}
		return strconv.Atoi(values[0])
	}
	teacherID, teacherErr := parseInt("teacherId")
	year, yearErr := parseInt("year")
	month, monthErr := parseInt("month")
	if teacherErr != nil {
		writeJournalError(w, journalimport.ErrInvalidTeacher)
		return
	}
	if yearErr != nil || monthErr != nil {
		writeJournalError(w, journalimport.ErrInvalidPeriod)
		return
	}
	file, err := files[0].Open()
	if err != nil {
		writeError(w, err)
		return
	}
	defer file.Close()
	metadata := journalimport.Metadata{TeacherID: teacherID, Year: year, Month: month, SourceFilename: files[0].Filename}
	if prepare {
		var req journalapply.PrepareRequest
		values := form.Value["review"]
		if len(values) != 1 || len(values[0]) > 4<<20 {
			writeJournalError(w, journalapply.ErrInvalidReview)
			return
		}
		decoder := json.NewDecoder(strings.NewReader(values[0]))
		decoder.DisallowUnknownFields()
		if err := decoder.Decode(&req); err != nil {
			writeJournalError(w, journalapply.ErrInvalidReview)
			return
		}
		var extra any
		if err := decoder.Decode(&extra); err != io.EOF {
			writeJournalError(w, journalapply.ErrInvalidReview)
			return
		}
		review, err := s.svc.JournalImportPrepare(r.Context(), file, metadata, req)
		if err != nil {
			writeJournalError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, review)
		return
	}
	preview, err := s.svc.JournalImportPreview(r.Context(), file, metadata)
	if err != nil {
		writeJournalError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, preview)
}

// A normalized preview is larger than its compressed workbook. Bound each
// stateless review and keep the student search request particularly small.
func decodeJournalReview(w http.ResponseWriter, r *http.Request, maxBytes int64, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes)
	defer r.Body.Close()
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	err := decoder.Decode(target)
	if err == nil {
		var extra any
		if err = decoder.Decode(&extra); err == io.EOF {
			return true
		}
	}
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		writeJournalError(w, journalimport.ErrLimitExceeded)
	} else {
		writeJournalError(w, journalmatch.ErrInvalidReview)
	}
	return false
}

func (s *Server) handleJournalImportRematch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request journalmatch.Request
	if !decodeJournalReview(w, r, 32<<20, &request) {
		return
	}
	matching, err := s.svc.JournalImportRematch(r.Context(), request)
	if err != nil {
		writeJournalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, matching)
}

func (s *Server) handleJournalImportStudentSearch(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct {
		TeacherID int    `json:"teacherId"`
		Query     string `json:"query"`
		Offset    int    `json:"offset"`
	}
	if !decodeJournalReview(w, r, 8<<10, &request) {
		return
	}
	result, err := s.svc.JournalImportStudentSearch(r.Context(), request.TeacherID, request.Query, request.Offset)
	if err != nil {
		writeJournalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleJournalImportApply(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct {
		Confirmed bool `json:"confirmed"`
	}
	if !decodeJournalReview(w, r, 1024, &request) {
		return
	}
	result, err := s.svc.JournalImportApply(r.Context(), r.PathValue("id"), request.Confirmed)
	if err != nil {
		writeJournalError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func writeJournalError(w http.ResponseWriter, err error) {
	status, code := http.StatusBadRequest, ""
	switch {
	case errors.Is(err, journalapply.ErrSourceChanged):
		status, code = http.StatusConflict, "sourceChanged"
	case errors.Is(err, journalapply.ErrMatchingChanged):
		status, code = http.StatusConflict, "matchingChanged"
	case errors.Is(err, journalapply.ErrStaleReview):
		status, code = http.StatusConflict, "staleReview"
	case errors.Is(err, journalapply.ErrUnreviewed):
		code = "unreviewed"
	case errors.Is(err, journalapply.ErrConfirmationRequired):
		code = "confirmationRequired"
	case errors.Is(err, journalapply.ErrPlanNotFound):
		status, code = http.StatusNotFound, "planNotFound"
	case errors.Is(err, invoice.ErrDraftAmountOutOfRange):
		code = "billingAmountOutOfRange"
	case errors.Is(err, journalapply.ErrInvalidReview), errors.Is(err, journalmatch.ErrInvalidReview):
		code = "invalidReview"
	case errors.Is(err, journalimport.ErrInvalidWorkbook):
		code = "invalidWorkbook"
	case errors.Is(err, journalimport.ErrUnsupportedStructure):
		code = "unsupportedStructure"
	case errors.Is(err, journalimport.ErrLimitExceeded):
		status, code = http.StatusRequestEntityTooLarge, "limitExceeded"
	case errors.Is(err, journalimport.ErrInvalidFileType):
		code = "invalidFileType"
	case errors.Is(err, journalimport.ErrInvalidPeriod):
		code = "invalidPeriod"
	case errors.Is(err, journalimport.ErrInvalidTeacher):
		code = "invalidTeacher"
	default:
		writeError(w, err)
		return
	}
	writeJSON(w, status, map[string]string{"error": err.Error(), "code": code})
}
