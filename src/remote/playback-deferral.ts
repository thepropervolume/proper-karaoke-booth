export function playbackDeferralMessage(count: number): string {
  return count === 1
    ? 'Your song couldn’t play and was moved later in the rotation. You can choose another song.'
    : 'Some of your songs couldn’t play and were moved later in the rotation. You can choose another song.';
}
