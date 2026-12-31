import { compileJourney } from "./resample";
import type { JourneySpec } from "./types";

self.onmessage = ({ data }: MessageEvent<JourneySpec>) => {
  try {
    self.postMessage({ journey: compileJourney(data) });
  } catch (err) {
    self.postMessage({ error: String(err) });
  }
};
