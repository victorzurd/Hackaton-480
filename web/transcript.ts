export type TranscriptFragment = {
  tiempoInicio: number;
  tiempoFin: number;
  texto: string;
};

export function formatTranscriptTimestamp(seconds: number): string {
  const wholeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(wholeSeconds / 60);
  const remainingSeconds = wholeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

export function getActiveTranscriptIndex(
  fragments: TranscriptFragment[],
  currentTime: number,
): number | null {
  let activeIndex: number | null = null;

  for (let index = 0; index < fragments.length; index += 1) {
    const fragment = fragments[index];
    if (fragment.tiempoInicio <= currentTime && currentTime < fragment.tiempoFin) {
      if (activeIndex === null || fragment.tiempoInicio > fragments[activeIndex].tiempoInicio) {
        activeIndex = index;
      }
    }
  }

  return activeIndex;
}
