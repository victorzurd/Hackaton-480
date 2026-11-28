// 1680 → "28:00"; 6062 → "1:41:02"
export function formatearTiempo(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const dos = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${dos(m)}:${dos(s)}` : `${m}:${dos(s)}`;
}
