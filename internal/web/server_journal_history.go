package web

import (
	"errors"
	"net/http"
	"strconv"

	"langschool/internal/backend"
)

func (s *Server) handleJournalHistoryList(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	values := r.URL.Query()
	filter := backend.JournalHistoryFilter{}
	for key, target := range map[string]*int{"year": &filter.Year, "month": &filter.Month, "teacherId": &filter.TeacherID, "offset": &filter.Offset} {
		if raw, ok := values[key]; ok {
			if len(raw) != 1 {
				writeJournalHistoryError(w, backend.ErrInvalidJournalHistoryFilter)
				return
			}
			n, err := strconv.Atoi(raw[0])
			if err != nil || n < 0 || (key != "offset" && n == 0) {
				writeJournalHistoryError(w, backend.ErrInvalidJournalHistoryFilter)
				return
			}
			*target = n
		}
	}
	for key, target := range map[string]*string{"status": &filter.Status, "sourceType": &filter.SourceType} {
		if raw, ok := values[key]; ok {
			if len(raw) != 1 {
				writeJournalHistoryError(w, backend.ErrInvalidJournalHistoryFilter)
				return
			}
			*target = raw[0]
		}
	}
	result, err := s.svc.ListJournalHistory(r.Context(), filter)
	if err != nil {
		writeJournalHistoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleJournalHistoryDetail(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	result, err := s.svc.GetJournalHistory(r.Context(), r.PathValue("id"))
	if err != nil {
		writeJournalHistoryError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func writeJournalHistoryError(w http.ResponseWriter, err error) {
	if errors.Is(err, backend.ErrInvalidJournalHistoryFilter) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "code": "invalidHistoryFilter"})
		return
	}
	writeJournalError(w, err)
}
