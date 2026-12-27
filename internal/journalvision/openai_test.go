package journalvision

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestOpenAIRequestAndUsage(t *testing.T) {
	text := `{"incomplete":false,"blocks":[{"id":1,"label":"Grupa","incomplete":false,"columns":[{"id":1,"rawDate":"3","status":"readable"}],"rows":[{"id":1,"rawName":"Synthetic Student","status":"readable","cells":[{"columnId":1,"rawValue":"1,5","status":"readable"}]}]}]}`
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer synthetic-key" {
			t.Error("wrong authorization")
		}
		var body map[string]any
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
			return
		}
		if body["model"] != DefaultModel || body["store"] != false || body["tools"] != nil {
			t.Errorf("unexpected provider options")
		}
		encoded, _ := json.Marshal(body)
		if !strings.Contains(string(encoded), `"strict":true`) || !strings.Contains(string(encoded), `"detail":"original"`) || !strings.Contains(string(encoded), "data:image/png;base64,") {
			t.Error("missing strict image request")
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"status": "completed", "model": DefaultModel, "usage": map[string]int{"input_tokens": 120, "output_tokens": 45}, "output": []any{map[string]any{"type": "message", "content": []any{map[string]any{"type": "output_text", "text": text}}}}})
	}))
	defer server.Close()
	provider := NewOpenAI("synthetic-key", "")
	provider.endpoint = server.URL
	provider.client = server.Client()
	extraction, usage, err := provider.Recognize(context.Background(), Image{MediaType: "image/png", Data: []byte("synthetic")})
	if err != nil || len(extraction.Blocks) != 1 || usage.Requests != 1 || usage.InputTokens != 120 || usage.OutputTokens != 45 {
		t.Fatalf("recognition: %+v %+v %v", extraction, usage, err)
	}
}

func TestOpenAIProviderErrors(t *testing.T) {
	for _, test := range []struct {
		name   string
		status int
		output string
		want   error
	}{
		{"auth", 401, "", ErrProviderAuth}, {"rate limit", 429, "", ErrProviderLimit}, {"timeout", 504, "", ErrProviderTimeout},
		{"malformed", 200, `{"incomplete":false,"blocks": [}`, ErrInvalidResponse},
		{"missing required field", 200, `{"incomplete":false,"blocks":[{"id":1,"label":"","incomplete":false,"columns":[{"id":1,"rawDate":"3","status":"readable"}],"rows":[{"id":1,"rawName":"A","status":"readable","cells":[{"columnId":1,"status":"blank"}]}]}]}`, ErrInvalidResponse},
	} {
		t.Run(test.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(test.status)
				if test.status == 200 {
					_ = json.NewEncoder(w).Encode(map[string]any{"status": "completed", "output": []any{map[string]any{"type": "message", "content": []any{map[string]any{"type": "output_text", "text": test.output}}}}})
				}
			}))
			defer server.Close()
			provider := NewOpenAI("synthetic-key", "")
			provider.endpoint = server.URL
			provider.client = server.Client()
			_, usage, err := provider.Recognize(context.Background(), Image{MediaType: "image/png", Data: []byte("synthetic")})
			if err != test.want || usage.Requests != 1 {
				t.Fatalf("got %v, usage %+v", err, usage)
			}
		})
	}
	t.Run("request cancellation", func(t *testing.T) {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { time.Sleep(50 * time.Millisecond) }))
		defer server.Close()
		provider := NewOpenAI("synthetic-key", "")
		provider.endpoint = server.URL
		provider.client = server.Client()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Millisecond)
		defer cancel()
		_, _, err := provider.Recognize(ctx, Image{MediaType: "image/png", Data: []byte("synthetic")})
		if err != ErrProviderTimeout {
			t.Fatal(err)
		}
	})
}
