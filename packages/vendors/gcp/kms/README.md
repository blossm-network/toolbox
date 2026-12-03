Cloud KMS encryption, decryption, public keys, signatures and verification.

Pass `project`, `location`, `ring` and `key` explicitly. `publicKey` and
`sign` also require `version`. This package does not read
those arguments from environment variables; deployment composition supplies them.
`createKey` uses `id` for the new key name instead of `key`.

`createKey` creates a symmetric ENCRYPT_DECRYPT key. `encrypt` accepts text and
returns encoded ciphertext (base64 by default). `decrypt` accepts base64
ciphertext and returns UTF-8 text with surrounding whitespace trimmed. This is
an existing text-secret contract, not byte-preserving decryption.

Signatures are ML-DSA (FIPS 204), the NIST post-quantum signature. A signing
key is created with `--default-algorithm=pq-sign-ml-dsa-65`.

`sign` signs the message itself with the given key version; ML-DSA takes no
digest. Encoding defaults to base64.

`signer({ project, location, ring, key })` resolves to `{ keyId, signFn }`:
the key's newest enabled ML-DSA version and a function that signs with it. The
lookup lists the key's versions (`cloudkms.cryptoKeyVersions.list`, in
`roles/cloudkms.viewer`) and is remembered for five minutes, so a key rotates
by adding a version and no signer is redeployed. With no enabled ML-DSA
version it throws.

`publicKey` returns a version's public key as PEM. It returns nothing for a
version that is not a plain number, does not exist, is not enabled or is not
ML-DSA, and throws when KMS itself fails. Either answer is remembered for five
minutes per version, for at most 100 versions, so a version number that names
nothing costs one KMS request per five minutes.

`verify({ project, location, ring, key })` returns
`({ message, signature, keyId, algorithm })`, which verifies against version
`keyId` and is false unless that version's key is of `algorithm`, such as
`"ML-DSA-65"`. Any enabled version of the key is trusted, so disabling a
version revokes what it signed within five minutes.

The adapter does not currently verify KMS request/response CRC32C fields. See
[Google's integrity guidance](https://docs.cloud.google.com/kms/docs/data-integrity-guidelines)
when choosing the required integrity guarantees for a consuming data path.
