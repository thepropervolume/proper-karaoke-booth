export function playbackDeferralMessage(count: number): string {
  return count === 1
    ? 'Your song couldn’t play and was moved later in the rotation.'
    : 'Some of your songs couldn’t play and were moved later in the rotation.';
}
