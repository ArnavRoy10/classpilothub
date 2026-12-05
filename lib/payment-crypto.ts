import 'server-only'

import crypto from 'node:crypto'

// Encrypts the centers' Razorpay secrets before they are stored (AES-256-GCM).
// The encryption key comes from the PAYMENT_KEYS_SECRET environment variable. Never change it after centers have saved keys.
function encryptionKey() {
  const secret = process.env.PAYMENT_KEYS_SECRET
  if (!secret || secret.length < 16) throw new Error('PAYMENT_KEYS_SECRET is not set on the server.')
  return crypto.createHash('sha256').update(secret).digest()
}

export function encryptSecret(plain: string) {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.')
}

export function decryptSecret(stored: string) {
  const [iv, tag, data] = stored.split('.').map((part) => Buffer.from(part, 'base64'))
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
}
