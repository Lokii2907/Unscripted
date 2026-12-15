import * as api from './api.js'

// Normalise a backend analysis into editable console state (flags start un-reviewed).
export const prepDraft = (res) => ({
  ...res,
  language: 'ta',
  rx_image: res.rx_image_url ? api.asset(res.rx_image_url) : res.rx_thumb || '',
  medicines: res.medicines.map((m) => ({ ...m, flags: (m.flags || []).map((f) => ({ ...f, ack: false })) })),
})
