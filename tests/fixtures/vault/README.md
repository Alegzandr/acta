Test certificates for `vault/file.rs`, made with OpenSSL for these tests only: the keys
open nothing. "Test CA" issued `api.example.test`; the password is `alexandre`.

- `pair.pem`: the key, the CA's certificate, then the certificate itself.
- `locked.pem`: the certificate and its key as an encrypted PKCS#8 key.
- `own.der`: the certificate alone.
- `own.p12`: key, certificate and CA (AES). `old.p12`: the same without the CA, in the
  RC2 and 3DES form Windows wrote for years. `open.p12`: no password.
