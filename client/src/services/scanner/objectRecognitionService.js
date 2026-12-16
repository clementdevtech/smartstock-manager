export async function getObjectDetectorAvailability() {
  const { hasMediaPipeObjectModel } = await import("./mediapipeObjectDetector");
  if (await hasMediaPipeObjectModel()) return true;
  const { hasAIDetectorModel } = await import("../../utils/aiDetector");
  return hasAIDetectorModel();
}

export async function recognizeObjects(image, { allowModelDownload = false, onProgress } = {}) {
  if (!image) throw new Error("Capture or upload an image first.");

  const { hasMediaPipeObjectModel, detectObjectsWithMediaPipe } =
    await import("./mediapipeObjectDetector");
  if (await hasMediaPipeObjectModel()) {
    return detectObjectsWithMediaPipe(image);
  }

  const { loadAIDetector, detectObjects } = await import("../../utils/aiDetector");
  await loadAIDetector({ allowDownload: allowModelDownload, onProgress });
  const detections = await detectObjects(image);

  const objects = detections
    .filter((item) => Number.isFinite(item?.score) && item.score >= 0.6)
    .map((item) => ({
      name: item.class,
      confidence: item.score,
      bbox: item.bbox,
    }))
    .sort((left, right) => right.confidence - left.confidence);

  return {
    objects,
    summary: objects.length
      ? `Local recognition found ${objects.length} possible object${objects.length === 1 ? "" : "s"}.`
      : "Local recognition did not find a confident object match.",
  };
}

function boxIntersectionOverUnion(first, second) {
  const left = Math.max(first[0], second[0]);
  const top = Math.max(first[1], second[1]);
  const right = Math.min(first[0] + first[2], second[0] + second[2]);
  const bottom = Math.min(first[1] + first[3], second[1] + second[3]);
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top);
  const firstArea = first[2] * first[3];
  const secondArea = second[2] * second[3];
  const union = firstArea + secondArea - intersection;
  return union > 0 ? intersection / union : 0;
}

export function createObjectTracker({ minimumOverlap = 0.25 } = {}) {
  let nextTrackId = 1;
  let previous = [];

  return {
    update(detections) {
      const usedTracks = new Set();
      const tracked = detections.map((detection) => {
        let bestMatch = null;
        let bestOverlap = minimumOverlap;
        for (const candidate of previous) {
          if (usedTracks.has(candidate.trackId) || candidate.name !== detection.name) continue;
          const overlap = boxIntersectionOverUnion(candidate.bbox, detection.bbox);
          if (overlap > bestOverlap) {
            bestMatch = candidate;
            bestOverlap = overlap;
          }
        }

        const trackId = bestMatch?.trackId || `object-${nextTrackId++}`;
        usedTracks.add(trackId);
        return { ...detection, trackId };
      });
      previous = tracked;
      return tracked;
    },
    reset() {
      previous = [];
    },
  };
}
