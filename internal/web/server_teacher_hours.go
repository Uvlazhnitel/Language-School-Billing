package web

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"langschool/internal/app/teacherhours"
)

func teacherHoursPeriod(r *http.Request) (int, int) {
	year, _ := strconv.Atoi(r.URL.Query().Get("year"))
	month, _ := strconv.Atoi(r.URL.Query().Get("month"))
	return year, month
}
func (s *Server) handleTeacherHoursList(w http.ResponseWriter, r *http.Request) {
	year, month := teacherHoursPeriod(r)
	result, err := s.svc.ListTeacherHours(r.Context(), year, month)
	writeTeacherHours(w, result, err)
}
func (s *Server) handleTeacherHoursReview(w http.ResponseWriter, r *http.Request) {
	var req teacherhours.Request
	if !decodeTeacherHours(w, r, &req) {
		return
	}
	id, _ := strconv.Atoi(r.PathValue("id"))
	year, month := teacherHoursPeriod(r)
	result, err := s.svc.ReviewTeacherHours(r.Context(), id, year, month, req)
	writeTeacherHours(w, result, err)
}
func (s *Server) handleTeacherHoursConfirm(w http.ResponseWriter, r *http.Request) {
	var req teacherhours.ConfirmRequest
	if !decodeTeacherHours(w, r, &req) {
		return
	}
	id, _ := strconv.Atoi(r.PathValue("id"))
	year, month := teacherHoursPeriod(r)
	result, err := s.svc.ConfirmTeacherHours(r.Context(), id, year, month, req)
	writeTeacherHours(w, result, err)
}
func (s *Server) handleTeacherHoursReopen(w http.ResponseWriter, r *http.Request) {
	var req teacherhours.ReopenRequest
	if !decodeTeacherHours(w, r, &req) {
		return
	}
	id, _ := strconv.Atoi(r.PathValue("id"))
	year, month := teacherHoursPeriod(r)
	result, err := s.svc.ReopenTeacherHours(r.Context(), id, year, month, req)
	writeTeacherHours(w, result, err)
}
func (s *Server) handleTeacherRate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		HourlyRateCents   *int64 `json:"hourlyRateCents"`
		ExpectedRateCents *int64 `json:"expectedRateCents"`
	}
	if !decodeTeacherHours(w, r, &req) {
		return
	}
	if req.HourlyRateCents == nil || req.ExpectedRateCents == nil {
		writeTeacherHours(w, nil, teacherhours.ErrInvalidRate)
		return
	}
	id, _ := strconv.Atoi(r.PathValue("id"))
	result, err := s.svc.UpdateTeacherRate(r.Context(), id, *req.HourlyRateCents, *req.ExpectedRateCents)
	writeTeacherHours(w, map[string]int64{"hourlyRateCents": result}, err)
}
func decodeTeacherHours(w http.ResponseWriter, r *http.Request, target any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 4<<20)
	defer func() { _ = r.Body.Close() }()
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(target); err == nil {
		var extra any
		if dec.Decode(&extra) == io.EOF {
			return true
		}
	}
	writeTeacherHours(w, nil, teacherhours.ErrInvalidDecision)
	return false
}
func writeTeacherHours(w http.ResponseWriter, result any, err error) {
	w.Header().Set("Cache-Control", "no-store")
	if err == nil {
		writeJSON(w, http.StatusOK, result)
		return
	}
	status, code := http.StatusBadRequest, ""
	switch {
	case errors.Is(err, teacherhours.ErrInvalidPeriod):
		code = "invalidPeriod"
	case errors.Is(err, teacherhours.ErrTeacherNotFound):
		status, code = http.StatusNotFound, "teacherNotFound"
	case errors.Is(err, teacherhours.ErrInvalidRate):
		code = "invalidRate"
	case errors.Is(err, teacherhours.ErrInvalidSelection):
		code = "invalidSelection"
	case errors.Is(err, teacherhours.ErrDuplicateSource):
		code = "duplicateSource"
	case errors.Is(err, teacherhours.ErrInvalidDecision):
		code = "invalidDecision"
	case errors.Is(err, teacherhours.ErrIncomplete):
		code = "incomplete"
	case errors.Is(err, teacherhours.ErrStale):
		status, code = http.StatusConflict, "stale"
	case errors.Is(err, teacherhours.ErrConfirmed):
		status, code = http.StatusConflict, "confirmed"
	case errors.Is(err, teacherhours.ErrNotConfirmed):
		status, code = http.StatusConflict, "notConfirmed"
	case errors.Is(err, teacherhours.ErrConfirmation):
		code = "confirmationRequired"
	case errors.Is(err, teacherhours.ErrRange):
		code = "range"
	case errors.Is(err, teacherhours.ErrLimit):
		code = "limit"
	default:
		writeError(w, err)
		return
	}
	writeJSON(w, status, map[string]string{"code": code, "error": err.Error()})
}
