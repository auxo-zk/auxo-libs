export { ZkProgramEnum, ErrorEnum };

const enum ZkProgramEnum {
    ECElGamalDecryption = 'EC-ElGamal-Decryption',
    ECElGamalEncryption = 'EC-ElGamal-Encryption',
    AHECElGamalDecryption = 'AHE-EC-ElGamal-Decryption',
    AHECElGamalEncryption = 'AHE-EC-ElGamal-Encryption',
}

const enum ErrorEnum {
    DECRYPTION = 'Incorrect decryption',
    DECRYPTION_COMMITMENT = 'Incorrect decryption commitment',
    ENCRYPTION = 'Incorrect encryption',
    ENCRYPTION_COMMITMENT = 'Incorrect encryption commitment',
    KEY = 'Incorrect key',
    TAG = 'Incorrect key, context or ciphertext',
    ZERO_KEY = 'Public key must not be zero',
    ZERO_NONCE = 'Nonce must not be zero',
}
