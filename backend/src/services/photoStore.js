// ── Photo storage ─────────────────────────────────────────────────────────
// Where booking photos live. Today: the assessment_images table (one photo per
// assessment, at most 5 MB, included in pg_dump backups). Moving to S3 later
// means changing only this file: callers just get an image_key back.

export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

/**
 * Store a photo inside the caller's transaction.
 * @param {import('pg').PoolClient} client
 * @returns {Promise<string>} the image_key to save on damage_assessments
 */
export async function savePhoto(client, assessmentId, bytes, contentType) {
  await client.query(
    'INSERT INTO assessment_images (assessment_id, content_type, bytes) VALUES ($1, $2, $3)',
    [assessmentId, contentType, bytes],
  );
  return `db:${assessmentId}`;
}

/**
 * @param {{ query: Function }} db  pool or client
 * @returns {Promise<{ bytes: Buffer, contentType: string } | null>}
 */
export async function loadPhoto(db, assessmentId) {
  const { rows } = await db.query(
    'SELECT bytes, content_type FROM assessment_images WHERE assessment_id = $1',
    [assessmentId],
  );
  return rows[0] ? { bytes: rows[0].bytes, contentType: rows[0].content_type } : null;
}
