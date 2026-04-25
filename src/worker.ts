export interface ImageData {
  id: string;
  name: string;
  buffer: ArrayBuffer;
  type: string;
}

export interface ProcessConfig {
  quality: number;
  format: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface WorkerMessage {
  type: 'process' | 'cancel';
  images?: ImageData[];
  config?: ProcessConfig;
}

export interface WorkerResponse {
  type: 'progress' | 'complete' | 'error' | 'single_complete' | 'single_start';
  progress?: number;
  total?: number;
  current?: number;
  imageId?: string;
  buffer?: ArrayBuffer;
  size?: number;
  error?: string;
}

const ctx: Worker = self as unknown as Worker;

let isCancelled = false;

function getFileExtension(mimeType: string): string {
  switch (mimeType) {
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'png';
  }
}

async function compressImage(
  imageData: ImageData,
  config: ProcessConfig
): Promise<ArrayBuffer> {
  const blob = new Blob([imageData.buffer], { type: imageData.type });
  const bitmap = await createImageBitmap(blob);
  
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const canvasCtx = canvas.getContext('2d');
  
  if (!canvasCtx) {
    throw new Error('无法创建 Canvas 上下文');
  }
  
  canvasCtx.drawImage(bitmap, 0, 0);
  
  const quality = config.quality / 100;
  let outputBlob: Blob;
  
  if (config.format === 'image/png') {
    outputBlob = await canvas.convertToBlob({ type: 'image/png' });
  } else {
    outputBlob = await canvas.convertToBlob({ 
      type: config.format, 
      quality: quality 
    });
  }
  
  return outputBlob.arrayBuffer();
}

async function processImages(images: ImageData[], config: ProcessConfig): Promise<void> {
  isCancelled = false;
  const total = images.length;
  
  for (let i = 0; i < total; i++) {
    if (isCancelled) {
      ctx.postMessage({
        type: 'error',
        error: '处理已取消'
      } as WorkerResponse);
      return;
    }
    
    const image = images[i];
    
    try {
      ctx.postMessage({
        type: 'single_start',
        imageId: image.id
      } as WorkerResponse);
      
      const resultBuffer = await compressImage(image, config);
      
      ctx.postMessage({
        type: 'single_complete',
        imageId: image.id,
        buffer: resultBuffer,
        size: resultBuffer.byteLength
      } as WorkerResponse, [resultBuffer]);
      
      const progress = Math.round(((i + 1) / total) * 100);
      ctx.postMessage({
        type: 'progress',
        progress,
        total,
        current: i + 1
      } as WorkerResponse);
      
    } catch (error) {
      ctx.postMessage({
        type: 'error',
        imageId: image.id,
        error: error instanceof Error ? error.message : '处理图片时出错'
      } as WorkerResponse);
    }
  }
  
  ctx.postMessage({
    type: 'complete'
  } as WorkerResponse);
}

ctx.addEventListener('message', (event: MessageEvent<WorkerMessage>) => {
  const { type, images, config } = event.data;
  
  switch (type) {
    case 'process':
      if (images && config) {
        processImages(images, config);
      }
      break;
    case 'cancel':
      isCancelled = true;
      break;
  }
});

export default ctx;
