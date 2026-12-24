// 公告通道的公開參數。這裡沒有任何秘密：
// - APP_KEY 只是讓倉庫裡的檔案不能被一眼看穿（混淆，不是保密）；
// - PUBLIC_JWK 用來驗證簽名：只有持有私鑰的人發出的公告和功能開關才會被接受。
export const APP_KEY_B64 = 'DMs0VuNn/3JU9ALqNw+XynrLu9pYJxPAAJe1OHdwrgY='
export const PUBLIC_JWK = { kty: 'EC', crv: 'P-256', x: 'ZotHSW_vxOescA0_WSDuCXtoMvMCU85UG6gfEBe2Szw', y: 'pmkNt0UplOlb82Bo0mEf0hilMaNh5AB-xh0yxftH5Zw', ext: true, key_ops: ['verify'] }
export const DEFAULT_REPO = 'chankaikai/Flowriter'
export const DEFAULT_BRANCH = 'main'
export const DEFAULT_PATH = '.github/.cache/fw-n.dat'
export const DEFAULT_SOURCES = [
  `https://raw.githubusercontent.com/${DEFAULT_REPO}/${DEFAULT_BRANCH}/${DEFAULT_PATH}`,
  `https://cdn.jsdelivr.net/gh/${DEFAULT_REPO}@${DEFAULT_BRANCH}/${DEFAULT_PATH}`
]
