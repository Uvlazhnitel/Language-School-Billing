package journalvision

import (
	"bytes"
	"context"
	"image"
	"image/color"
	"image/png"
	"testing"
	"time"

	"langschool/internal/journalimport"
)

type fakeProvider struct {
	calls     int
	recognize func(Image) (Extraction, error)
}

func (p *fakeProvider) Recognize(_ context.Context, image Image) (Extraction, journalimport.AIUsage, error) {
	p.calls++
	result, err := p.recognize(image)
	return result, journalimport.AIUsage{Model: "synthetic", Requests: 1, InputTokens: 100, OutputTokens: 20}, err
}
func syntheticImage(t *testing.T, name string, red uint8) Image {
	t.Helper()
	picture := image.NewRGBA(image.Rect(0, 0, 100, 100))
	picture.Set(0, 0, color.RGBA{R: red, A: 255})
	var data bytes.Buffer
	if err := png.Encode(&data, picture); err != nil {
		t.Fatal(err)
	}
	image, err := ReadImage(&data, name)
	if err != nil {
		t.Fatal(err)
	}
	return image
}
func sampleBlock() Block {
	return Block{ID: 1, Label: "Grupa", Columns: []Column{{ID: 1, RawDate: "3.9", Status: Readable}, {ID: 2, RawDate: "10", Status: Readable}}, Rows: []Row{
		{ID: 1, RawName: "Synthetic Student", Status: Readable, Cells: []Cell{{ColumnID: 1, RawValue: "1,5", Status: Readable}, {ColumnID: 2, RawValue: "0.25", Status: Readable}}},
		{ID: 2, RawName: "Synthetic Classmate", Status: Readable, Cells: []Cell{{ColumnID: 1, RawValue: "0,75", Status: Readable}, {ColumnID: 2, Status: Blank}}},
	}}
}
func photoMeta() journalimport.Metadata {
	return journalimport.Metadata{TeacherID: 1, Year: 2026, Month: 9}
}
func reviewOf(state *Session) ReviewRequest {
	request := ReviewRequest{Revision: state.Revision, ConfirmOverlaps: state.OverlapsConfirmed}
	for _, page := range state.Pages {
		request.Pages = append(request.Pages, page.PageEdit)
	}
	return request
}
func review(t *testing.T, store *Store, state *Session, request ReviewRequest) *Session {
	t.Helper()
	result, err := store.Review(1, state.ID, request)
	if err != nil {
		t.Fatal(err)
	}
	return result
}
func TestPhotoNormalizeAndCorrect(t *testing.T) {
	provider := &fakeProvider{recognize: func(Image) (Extraction, error) {
		block := sampleBlock()
		// A missing response cell remains unknown. Invalid dates and values need
		// review as well, even when the transcription is valid JSON.
		block.Rows[0].Cells = block.Rows[0].Cells[:1]
		block.Rows[1].Cells[0].RawValue = "0.3"
		block.Columns[1].RawDate = "31.9"
		return Extraction{Blocks: []Block{block}}, nil
	}}
	store := NewStore(provider)
	state, _, err := store.Recognize(context.Background(), 1, photoMeta(), []Image{syntheticImage(t, "page.png", 1)})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Cancel(1, state.ID)
	if state.Ready || state.Preview != nil || state.Pages[0].Blocks[0].Rows[0].Cells[1].Status != Unreadable {
		t.Fatalf("incomplete extraction: %+v", state)
	}
	if _, _, _, err = store.Trusted(1, state.ID, state.Revision); err != ErrIncomplete {
		t.Fatalf("unreviewed data accepted: %v", err)
	}
	request := reviewOf(state)
	request.Pages[0].Confirmed = true
	state = review(t, store, state, request)
	if state.Ready {
		t.Fatal("invalid values confirmed")
	}
	request = reviewOf(state)
	block := &request.Pages[0].Blocks[0]
	block.Columns[1].RawDate = "10/9"
	block.Rows[0].Cells[1] = Cell{ColumnID: 2, RawValue: "0,25", Status: Readable}
	block.Rows[1].Cells[0].RawValue = "0.75"
	// Add a visible missing third student, keeping stable coordinates.
	block.Rows = append(block.Rows, Row{ID: -2, RawName: "Synthetic Third", Status: Readable, Cells: []Cell{{ColumnID: 1, RawValue: "0.5", Status: Readable}, {ColumnID: 2, Status: Blank}}})
	state = review(t, store, state, request)
	if state.Ready || state.Pages[0].Confirmed {
		t.Fatal("corrections did not invalidate confirmation")
	}
	oldRevision := state.Revision - 1
	if _, _, _, err = store.Trusted(1, state.ID, oldRevision); err != ErrRevision {
		t.Fatal("stale revision accepted")
	}
	request = reviewOf(state)
	request.Pages[0].Confirmed = true
	state = review(t, store, state, request)
	if !state.Ready || state.Preview == nil {
		t.Fatalf("corrected photo not ready: %+v", state.Pages[0].Issues)
	}
	preview := state.Preview
	if preview.Blocks[0].LessonType != journalimport.Group || preview.Summary.StudentHours != 3 || preview.Summary.TeacherHours != 1.75 || preview.Blocks[0].Students[1].AttendanceEntries[1].Hours == nil || *preview.Blocks[0].Students[1].AttendanceEntries[1].Hours != 0 {
		t.Fatalf("photo totals: %+v", preview)
	}
	if provider.calls != 1 {
		t.Fatal("review caused another provider request")
	}
	if _, _, _, err = store.Trusted(2, state.ID, state.Revision); err != ErrSession {
		t.Fatal("other administrator received review")
	}
	_, source, _, err := store.Trusted(1, state.ID, state.Revision)
	if err != nil || len(source.Images) != 1 || !source.Images[0].Included || len(source.Evidence) == 0 || source.Usage.Requests != 1 {
		t.Fatalf("source evidence: %+v %v", source, err)
	}
}

func TestPhotoGroupClassificationAndExclusions(t *testing.T) {
	for _, test := range []struct {
		name    string
		remove  bool
		exclude bool
		want    journalimport.LessonType
	}{
		{"single listed", true, false, journalimport.Individual}, {"excluded listed row", false, true, journalimport.Group},
	} {
		t.Run(test.name, func(t *testing.T) {
			provider := &fakeProvider{recognize: func(Image) (Extraction, error) {
				block := sampleBlock()
				if test.remove {
					block.Rows = block.Rows[:1]
				}
				return Extraction{Blocks: []Block{block}}, nil
			}}
			store := NewStore(provider)
			state, _, err := store.Recognize(context.Background(), 1, photoMeta(), []Image{syntheticImage(t, "page.png", 1)})
			if err != nil {
				t.Fatal(err)
			}
			defer store.Cancel(1, state.ID)
			if test.exclude {
				req := reviewOf(state)
				req.Pages[0].Blocks[0].Rows[1].Excluded = true
				req.Pages[0].Blocks[0].Rows[1].Reason = "Unreadable portion"
				state = review(t, store, state, req)
			}
			req := reviewOf(state)
			req.Pages[0].Confirmed = true
			state = review(t, store, state, req)
			if !state.Ready || state.Preview.Blocks[0].LessonType != test.want || len(state.Preview.Blocks[0].Students) != 1 {
				t.Fatalf("classification: %+v", state)
			}
		})
	}
}

func TestPhotoBatchRetryAndOverlap(t *testing.T) {
	failure := true
	provider := &fakeProvider{recognize: func(image Image) (Extraction, error) {
		if image.Name == "two.png" && failure {
			failure = false
			return Extraction{}, ErrProviderTimeout
		}
		return Extraction{Blocks: []Block{sampleBlock()}}, nil
	}}
	store := NewStore(provider)
	one, two := syntheticImage(t, "one.png", 1), syntheticImage(t, "two.png", 2)
	if _, _, err := store.Recognize(context.Background(), 1, photoMeta(), []Image{one, one}); err != ErrDuplicate || provider.calls != 0 {
		t.Fatal("duplicate processed")
	}
	state, _, err := store.Recognize(context.Background(), 1, photoMeta(), []Image{one, two})
	if err != nil {
		t.Fatal(err)
	}
	defer store.Cancel(1, state.ID)
	if state.Pages[0].Status != "recognized" || state.Pages[1].Status != "failed" || provider.calls != 2 {
		t.Fatalf("partial results: %+v", state)
	}
	// The chosen partial-failure policy also allows a reasoned exclusion
	// without first retrying the failed page.
	req := reviewOf(state)
	req.Pages[0].Confirmed = true
	req.Pages[1].Excluded = true
	req.Pages[1].Reason = "Unreadable photo"
	state = review(t, store, state, req)
	if !state.Ready || provider.calls != 2 {
		t.Fatal("failed page was not explicitly excluded")
	}
	same, _, err := store.Recognize(context.Background(), 1, photoMeta(), []Image{two, one})
	if err != nil || same.ID != state.ID || same.Pages[0].Hash != two.Hash || provider.calls != 2 || same.SourceFingerprint != state.SourceFingerprint {
		t.Fatal("reordered retry made a paid call")
	}
	state, _, err = store.Retry(context.Background(), 1, state.ID, same.Revision, two)
	if err != nil || provider.calls != 3 || len(state.Overlaps) != 1 {
		t.Fatalf("retry/overlap: %+v %v", state, err)
	}
	req = reviewOf(state)
	for i := range req.Pages {
		req.Pages[i].Confirmed = true
	}
	state = review(t, store, state, req)
	if state.Ready {
		t.Fatal("unreviewed overlap accepted")
	}
	req = reviewOf(state)
	req.ConfirmOverlaps = true
	state = review(t, store, state, req)
	if !state.Ready || state.Preview.Summary.StudentHours != 5 {
		t.Fatalf("confirmed separate blocks: %+v", state.Preview)
	}
	req = reviewOf(state)
	req.Pages[0].Excluded = true
	req.Pages[0].Reason = "Duplicate photographed section"
	state = review(t, store, state, req)
	if !state.Ready || state.Preview.Summary.StudentHours != 2.5 {
		t.Fatal("reasoned exclusion failed")
	}
}
func TestPhotoSessionExpiryAndImageValidation(t *testing.T) {
	if _, err := ReadImage(bytes.NewBufferString("not an image"), "bad.png"); err != ErrImage {
		t.Fatal(err)
	}
	if _, _, err := NewStore(nil).Recognize(context.Background(), 1, photoMeta(), nil); err != ErrDisabled {
		t.Fatal(err)
	}
	provider := &fakeProvider{recognize: func(Image) (Extraction, error) { return Extraction{Blocks: []Block{sampleBlock()}}, nil }}
	store := NewStore(provider)
	store.ttl = 25 * time.Millisecond
	state, _, err := store.Recognize(context.Background(), 1, photoMeta(), []Image{syntheticImage(t, "page.png", 1)})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(60 * time.Millisecond)
	if _, err = store.Get(1, state.ID); err != ErrSession {
		t.Fatal("expired review remained accessible")
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	if len(store.sessions) != 0 {
		t.Fatal("expired review was not purged")
	}
}
