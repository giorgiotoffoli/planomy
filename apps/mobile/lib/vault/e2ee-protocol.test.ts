import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { test } from 'node:test'
import { pbkdf2Async } from '@noble/hashes/pbkdf2.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { fromByteArray, toByteArray } from 'base64-js'
import { createE2EEProtocol, type VaultCryptoPrimitives } from './e2ee-protocol.ts'
import { decodeNoteValue, encodeNoteValue } from '../../../../src/lib/notes.ts'

const subtle = webcrypto.subtle

const webCryptoPrimitives: VaultCryptoPrimitives = {
  async deriveWrappingKey(password, salt, iterations) {
    const key = await subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits'])
    return new Uint8Array(await subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      key,
      256,
    ))
  },
  async randomBytes(length) {
    return webcrypto.getRandomValues(new Uint8Array(length))
  },
  async aesGcmEncrypt(keyBytes, iv, plaintext) {
    const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt'])
    return new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext))
  },
  async aesGcmDecrypt(keyBytes, iv, ciphertextWithTag) {
    const key = await subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt'])
    return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertextWithTag))
  },
}

async function webFixture() {
  const password = 'correct horse battery staple'
  const masterKey = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
  const salt = Uint8Array.from({ length: 16 }, (_, index) => 255 - index)
  const wrappingIv = Uint8Array.from({ length: 12 }, (_, index) => index + 4)
  const wrappingKey = await webCryptoPrimitives.deriveWrappingKey(
    new TextEncoder().encode(password),
    salt,
    310_000,
  )
  const wrappedMasterKey = await webCryptoPrimitives.aesGcmEncrypt(
    wrappingKey,
    wrappingIv,
    masterKey,
  )
  const payload = {
    wrappedMasterKey: fromByteArray(wrappedMasterKey),
    wrappingKeySalt: fromByteArray(salt),
    wrappingKeyIv: fromByteArray(wrappingIv),
    kdf: 'PBKDF2-SHA-256' as const,
    kdfIterations: 310_000,
    wrappingAlgorithm: 'AES-GCM' as const,
    version: 1 as const,
  }
  const valueIv = Uint8Array.from({ length: 12 }, (_, index) => 42 + index)
  const valueCiphertext = await webCryptoPrimitives.aesGcmEncrypt(
    masterKey,
    valueIv,
    new TextEncoder().encode('Web task: prepare the launch notes 🪴'),
  )
  return {
    password,
    masterKey,
    payload,
    encryptedValue: `e2ee:v1:${fromByteArray(valueIv)}:${fromByteArray(valueCiphertext)}`,
  }
}

test('native protocol reads the existing Web Crypto keychain and task cipher format', async () => {
  const fixture = await webFixture()
  const protocol = createE2EEProtocol(webCryptoPrimitives)

  const unwrapped = await protocol.unwrapMasterKey(fixture.password, fixture.payload)
  assert.deepEqual(unwrapped, fixture.masterKey)
  assert.equal(
    await protocol.decryptString(fixture.encryptedValue, unwrapped),
    'Web task: prepare the launch notes 🪴',
  )

  const mobileEncrypted = await protocol.encryptString('Saved from mobile', unwrapped)
  assert.match(mobileEncrypted, /^e2ee:v1:[A-Za-z0-9+/]+=*:[A-Za-z0-9+/]+=*$/)
  assert.equal(
    await protocol.decryptString(mobileEncrypted, fixture.masterKey),
    'Saved from mobile',
  )
})

test('web and native E2EE can exchange encrypted note fields and empty titles', async () => {
  const protocol = createE2EEProtocol(webCryptoPrimitives)
  const key = Uint8Array.from({ length: 32 }, (_, index) => index + 11)
  const fields = [
    ['title', 'Field journal'],
    ['content', JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cross platform note body 🪴' }] }] })],
    ['folder', 'Research archive'],
    ['tag', 'field work'],
    ['empty title', ''],
  ] as const

  async function encryptWithWebCrypto(value: string, sequence: number) {
    const iv = Uint8Array.from({ length: 12 }, (_, index) => sequence + index)
    const keyObject = await subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt'])
    const ciphertext = new Uint8Array(await subtle.encrypt(
      { name: 'AES-GCM', iv },
      keyObject,
      new TextEncoder().encode(encodeNoteValue(value)),
    ))
    return `e2ee:v1:${fromByteArray(iv)}:${fromByteArray(ciphertext)}`
  }

  async function decryptWithWebCrypto(value: string) {
    const [, version, encodedIv, encodedCiphertext] = value.split(':')
    assert.equal(version, 'v1')
    const keyObject = await subtle.importKey('raw', key, 'AES-GCM', false, ['decrypt'])
    const plaintext = await subtle.decrypt(
      { name: 'AES-GCM', iv: toByteArray(encodedIv) },
      keyObject,
      toByteArray(encodedCiphertext),
    )
    return decodeNoteValue(new TextDecoder().decode(plaintext))
  }

  for (const [field, plaintext] of fields) {
    const webCiphertext = await encryptWithWebCrypto(plaintext, field.length + 1)
    assert.equal(
      decodeNoteValue(await protocol.decryptString(webCiphertext, key)),
      plaintext,
      `native app can read web encrypted ${field}`,
    )

    const nativeCiphertext = await protocol.encryptString(encodeNoteValue(plaintext), key)
    assert.equal(
      await decryptWithWebCrypto(nativeCiphertext),
      plaintext,
      `web app can read native encrypted ${field}`,
    )
  }
  key.fill(0)
})

test('native protocol creates a keychain payload that Web Crypto can unlock', async () => {
  const protocol = createE2EEProtocol(webCryptoPrimitives)
  const password = 'planomy vault key for new account'
  const created = await protocol.createWrappedMasterKey(password)

  assert.equal(created.masterKey.byteLength, 32)
  assert.equal(created.payload.kdf, 'PBKDF2-SHA-256')
  assert.equal(created.payload.kdfIterations, 310_000)
  assert.equal(created.payload.wrappingAlgorithm, 'AES-GCM')
  assert.equal(created.payload.version, 1)

  const reopened = await protocol.unwrapMasterKey(password, created.payload)
  assert.deepEqual(reopened, created.masterKey)
  reopened.fill(0)
  created.masterKey.fill(0)
})

test('native vault creation enforces the web minimum key length', async () => {
  const protocol = createE2EEProtocol(webCryptoPrimitives)
  await assert.rejects(
    () => protocol.createWrappedMasterKey('too-short'),
    /at least 12 characters/,
  )
})

test('PBKDF2-SHA-256 from the mobile KDF matches Web Crypto at the stored work factor', async () => {
  const password = new TextEncoder().encode('one existing Planomy vault password')
  const salt = Uint8Array.from({ length: 16 }, (_, index) => index * 7)
  const webKey = await webCryptoPrimitives.deriveWrappingKey(password, salt, 310_000)
  const mobileKey = await pbkdf2Async(sha256, password, salt, {
    c: 310_000,
    dkLen: 32,
  })
  assert.deepEqual(mobileKey, webKey)
})

test('wrong password, modified ciphertext, and unsupported versions fail closed', async () => {
  const fixture = await webFixture()
  const protocol = createE2EEProtocol(webCryptoPrimitives)
  await assert.rejects(
    () => protocol.unwrapMasterKey('wrong password', fixture.payload),
    /Could not unlock the vault/,
  )
  const masterKey = await protocol.unwrapMasterKey(fixture.password, fixture.payload)
  const changed = fixture.encryptedValue.replace(/.$/, 'A')
  await assert.rejects(() => protocol.decryptString(changed, masterKey))
  await assert.rejects(
    () => protocol.decryptString('e2ee:v2:AAAA:BBBB', masterKey),
    /unsupported version/,
  )
})

test('empty values and legacy plaintext keep the web app semantics', async () => {
  const protocol = createE2EEProtocol(webCryptoPrimitives)
  const key = new Uint8Array(32)
  assert.equal(await protocol.encryptString('', key), '')
  assert.equal(await protocol.decryptString('', key), '')
  assert.equal(await protocol.decryptString('legacy clear value', key), 'legacy clear value')
})
