// The scan context of one capture (CAP-41, SCREENS.md § Navigation: the capture flow is a full-screen modal over the
// tabs). It lives in memory for the modal's lifetime: the scan id, the prepared photos and their dHashes, the uploaded
// image refs and the `/scans/analyse` answer. The review screens (Already in collection CAP-42, AI review CAP-43,
// Manual entry CAP-25) read it; closing the modal (Cancel, Retake, Discard, Save) clears it. Never persisted.
import type { AnalyseResponse, ImageRef, Source } from '@capcollector/shared';

import type { FormValues } from '../cap/form-model.js';
import type { CapPhoto } from '../images/resize.js';

export interface CapturedSide {
  readonly photo: CapPhoto;
  /** Set once the photo is uploaded (`POST /uploads` + presigned PUT). */
  ref?: ImageRef;
}

export interface CaptureSession {
  readonly scanId: string;
  /** "Use AI identification" as it was when the scan started (Settings). */
  readonly useAi: boolean;
  /** Pocket the scan was started from (album sheet, CAP-52); none from the Scan tab. */
  readonly targetLocationCode?: string;
  top?: CapturedSide;
  underside?: CapturedSide;
  response?: AnalyseResponse;
  /**
   * Set when the fields come from an external AI's answer (CAP-45, ADR-007): its author (`external:<provider>`) and
   * the pending request to mark `reviewed` once the review saves.
   */
  readonly exchange?: { readonly source: Source; readonly requestId?: string; readonly notes?: string };
  /**
   * Set when the scan is one item of a batch (CAP-84, ADR-009 §3): screens 3/4/5 show the batch strip, and Save /
   * Update / Discard go to the next item instead of Detail. `placeAsYouGo` false → saved without a location.
   */
  readonly batch?: { readonly batchId: string; readonly index: number; readonly placeAsYouGo: boolean };
  /**
   * Manual entry's "Identify with AI" (CAP-130): what the form held when the photo turned out to be a duplicate, so
   * Back from Already in collection reopens the form as it was.
   */
  readonly draft?: FormValues;
  /**
   * "Es esta" on a similar cap (CAP-133, ADR-014 §3): the analyse answer the owner left for Already in collection,
   * whose `response` is then that answer as a `duplicate` of the chosen cap. Back to AI review restores it.
   */
  readonly similarFrom?: AnalyseResponse;
}

export interface CaptureStore {
  current(): CaptureSession | null;
  /** Start a new capture, dropping any previous one. */
  start(session: CaptureSession): CaptureSession;
  clear(): void;
}

export function createCaptureStore(): CaptureStore {
  let session: CaptureSession | null = null;
  return {
    current: () => session,
    start: (next) => (session = next),
    clear: () => {
      session = null;
    },
  };
}
