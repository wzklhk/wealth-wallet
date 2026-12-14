import { processWorkbook, type CryptoRequest } from './encrypted'

self.onmessage = async ({ data }: MessageEvent<CryptoRequest>) => {
  try {
    const result = await processWorkbook(data)
    self.postMessage(result, { transfer: [result.buffer] })
  } catch (error) {
    self.postMessage(error instanceof Error ? error.message : 'invalid')
  }
}
