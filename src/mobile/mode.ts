export function useMobile(mode: string | null, shortSide: number, coarse: boolean, touches: number, hover: boolean) {
  if (mode === 'desktop' || mode === 'mobile') return mode === 'mobile';
  return shortSide <= 820 && (coarse || (touches > 1 && !hover));
}
