import { useEffect, useRef, useState } from "react";
import type { JournalDecisions, JournalMatchingResult, JournalPreview, PhotoRecognitionRef } from "../lib/api";
import { rematchJournalPhotos } from "../lib/journalVision";
import { rematchJournalImport } from "../lib/attendance";
import { emptyJournalDecisions } from "../lib/journalReview";

export type JournalMatchingState = {
  result: JournalMatchingResult | null;
  decisions: JournalDecisions;
  loading: boolean;
  error: unknown;
};

function initialState(): JournalMatchingState {
  return { result: null, decisions: emptyJournalDecisions(), loading: false, error: null };
}

export function useJournalMatching() {
  const [state, setState] = useState(initialState);
  const source = useRef<JournalPreview | null>(null);
  const photo = useRef<PhotoRecognitionRef | null>(null);
  const choices = useRef(emptyJournalDecisions());
  const request = useRef<AbortController | null>(null);

  useEffect(() => () => request.current?.abort(), []);

  function reset() {
    request.current?.abort();
    request.current = null;
    source.current = null;
    photo.current = null;
    choices.current = emptyJournalDecisions();
    setState(initialState());
  }

  function start(preview: JournalPreview, result: JournalMatchingResult, photoRef?: PhotoRecognitionRef) {
    request.current?.abort();
    request.current = null;
    source.current = preview;
    photo.current = photoRef ?? null;
    choices.current = emptyJournalDecisions();
    setState({ result, decisions: choices.current, loading: false, error: null });
  }

  function change(update: (previous: JournalDecisions) => JournalDecisions) {
    const preview = source.current;
    if (!preview) return;
    const decisions = update(choices.current);
    choices.current = decisions;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState((previous) => ({ ...previous, decisions, loading: true, error: null }));
    const pending = photo.current ? rematchJournalPhotos(photo.current.id, photo.current.revision, decisions, controller.signal) : rematchJournalImport(preview, decisions, controller.signal);
    void pending
      .then((result) => {
        if (request.current === controller && !controller.signal.aborted) {
          setState({ result, decisions, loading: false, error: null });
        }
      })
      .catch((error: unknown) => {
        if (request.current === controller && !controller.signal.aborted) {
          setState((previous) => ({ ...previous, loading: false, error }));
        }
      });
  }

  return { ...state, start, reset, change, retry: () => change((previous) => previous) };
}
