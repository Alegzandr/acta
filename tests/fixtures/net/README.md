`root.pem` is the root of a made-up company, made with `openssl` for these tests only. Its key was not kept, and nothing trusts it.

`localhost.pem` (certificate and key) and `localhost.p12` (the same, password `alexandre`) are a server of the tests on this computer and a client that shows who it is. Made with `openssl` for these tests only; nothing trusts them.
