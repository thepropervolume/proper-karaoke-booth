/** Private local reviewer subprocess. The authenticated gateway owns actor authorization. */
import { MySqlPublicProfileSafety } from '../src/relay/public-profile-safety';
import { openReviewerPool } from '../src/relay/public-profile-reviewer-config';
import { encodeReviewerResponse, handleReviewerRequest, parseReviewerRequest, REVIEW_REQUEST_BYTES, reviewError, type ReviewerRequest, type ReviewerResponse } from '../src/relay/public-profile-review-json';

async function readRequest(): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  const timer = setTimeout(() => process.stdin.destroy(new Error('Input timeout.')), 5000);
  try {
    for await (const chunk of process.stdin) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.byteLength;
      if (size > REVIEW_REQUEST_BYTES) throw new Error('Input is oversized.');
      chunks.push(bytes);
    }
    return Buffer.concat(chunks);
  } finally { clearTimeout(timer); }
}

async function run(): Promise<string> {
  if (process.argv.length !== 2) return encodeReviewerResponse(reviewError('INVALID_REQUEST'));
  let request: ReviewerRequest | null;
  try { request = parseReviewerRequest(await readRequest()); }
  catch { return encodeReviewerResponse(reviewError('INVALID_REQUEST')); }
  if (!request) return encodeReviewerResponse(reviewError('INVALID_REQUEST'));
  const mutation = ['approve', 'suspend', 'resume', 'resolve'].includes(request.operation);
  let pool: ReturnType<typeof openReviewerPool> | undefined;
  let response: ReviewerResponse;
  let handlerEntered = false;
  try {
    pool = openReviewerPool();
    const safety = new MySqlPublicProfileSafety(pool);
    // Current account schemas include public handles in both the reviewer and
    // relay projection. Failing closed prevents approval of a mismatched digest.
    if (!await safety.check(true)) return encodeReviewerResponse(reviewError('UNAVAILABLE'));
    handlerEntered = true;
    response = await handleReviewerRequest(request, safety);
  } catch { response = reviewError(handlerEntered && mutation ? 'UNCONFIRMED' : 'UNAVAILABLE'); }
  finally { await pool?.end().catch(() => {}); }
  return encodeReviewerResponse(response, mutation);
}

process.stdout.on('error', () => { process.exitCode = 1; });
void run().then(line => { process.stdout.write(line); }, () => { process.exitCode = 1; });
