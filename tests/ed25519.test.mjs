import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'

// Exercise the DER → OpenSSH conversion deterministically. Only the public
// encoding is under test. These artificial bytes are never used to sign.
test('Ed25519 · les zéros en tête des 32 octets publics sont conservés', async (t) => {
  const generate = crypto.generateKeyPairSync
  const expected = Buffer.alloc(32, 0x42)
  expected.fill(0, 0, 2)
  t.mock.method(crypto, 'generateKeyPairSync', (type, options) => {
    const pair = generate(type, options)
    expected.copy(pair.publicKey, pair.publicKey.length - expected.length)
    return pair
  })
  // ssh2 captures the generator when first imported in this test process.
  const { default: ssh2 } = await import('ssh2')
  const pair = ssh2.utils.generateKeyPairSync('ed25519')
  const wire = Buffer.from(pair.public.split(' ')[1], 'base64')
  const offset = 4 + wire.readUInt32BE(0)
  assert.equal(wire.readUInt32BE(offset), 32)
  assert.deepEqual(wire.subarray(offset + 4), expected)
  for (const encoded of [pair.public, pair.private]) {
    const parsed = ssh2.utils.parseKey(encoded)
    assert.ok(!(parsed instanceof Error))
    assert.deepEqual(parsed.getPublicSSH(), wire)
  }
})
