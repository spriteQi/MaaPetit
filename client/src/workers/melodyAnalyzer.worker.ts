import { detectLeadMelody } from '../utils/music/leadMelody';
import { detectRhythmAnalysis } from '../utils/music/rhythmAnalysis';
import type { MelodyAnalyzeRequest, MelodyAnalyzeResponse } from '../utils/music/types';

interface WorkerScope {
  onmessage: ((event: MessageEvent<MelodyAnalyzeRequest>) => void) | null;
  postMessage(message: MelodyAnalyzeResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  const request = event.data;
  if (!request || request.type !== 'analyze') return;
  try {
    if (request.mode === 'rhythm') {
      const rhythm = detectRhythmAnalysis(request.samples, request.sampleRate);
      scope.postMessage({ type: 'done', id: request.id, notes: [], mode: 'rhythm', rhythm });
      return;
    }
    const analysis = detectLeadMelody(request.samples, request.sampleRate);
    scope.postMessage({
      type: 'done',
      id: request.id,
      notes: analysis.notes,
      ...(analysis.estimatedTonicPitchClass === undefined
        ? {}
        : { estimatedTonicPitchClass: analysis.estimatedTonicPitchClass }),
    });
  } catch (error) {
    scope.postMessage({
      type: 'error',
      id: request.id,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
