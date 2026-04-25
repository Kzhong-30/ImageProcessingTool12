import React, { useState, useRef, useCallback, useEffect } from 'react';
import JSZip from 'jszip';

// Types
interface ImageFile {
  id: string;
  file: File;
  name: string;
  preview: string;
  originalSize: number;
  processedBuffer?: ArrayBuffer;
  processedSize?: number;
  status: 'pending' | 'processing' | 'done' | 'error';
}

interface ProcessConfig {
  quality: number;
  format: 'image/jpeg' | 'image/png' | 'image/webp';
}

// Worker types
interface WorkerMessage {
  type: 'process' | 'cancel';
  images?: Array<{ id: string; name: string; buffer: ArrayBuffer; type: string }>;
  config?: ProcessConfig;
}

interface WorkerResponse {
  type: 'progress' | 'complete' | 'error' | 'single_complete' | 'single_start';
  progress?: number;
  total?: number;
  current?: number;
  imageId?: string;
  buffer?: ArrayBuffer;
  size?: number;
  error?: string;
}

const formatSize = (bytes: number): string => {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const getFileExtension = (mimeType: string): string => {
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
};

const getFileNameWithoutExtension = (fileName: string): string => {
  return fileName.replace(/\.[^/.]+$/, '');
};

const App: React.FC = () => {
  const [images, setImages] = useState<ImageFile[]>([]);
  const [quality, setQuality] = useState<number>(80);
  const [targetFormat, setTargetFormat] = useState<'image/jpeg' | 'image/png' | 'image/webp'>('image/webp');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [estimatedSavings, setEstimatedSavings] = useState<{ size: number; percent: number } | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);

  // Initialize Worker
  useEffect(() => {
    // Create worker using Vite's worker import
    // We'll use a blob URL approach since we're in a module
    workerRef.current = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    
    const worker = workerRef.current;
    
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const response = event.data;
      
      switch (response.type) {
        case 'progress':
          if (response.progress !== undefined) {
            setProgress(response.progress);
          }
          break;
          
        case 'single_start':
          if (response.imageId) {
            setImages(prev => prev.map(img => 
              img.id === response.imageId 
                ? { ...img, status: 'processing' }
                : img
            ));
          }
          break;
          
        case 'single_complete':
          if (response.imageId && response.buffer && response.size !== undefined) {
            setImages(prev => prev.map(img => 
              img.id === response.imageId 
                ? { 
                    ...img, 
                    status: 'done',
                    processedBuffer: response.buffer,
                    processedSize: response.size
                  }
                : img
            ));
          }
          break;
          
        case 'complete':
          setIsProcessing(false);
          setProgress(100);
          break;
          
        case 'error':
          console.error('Worker error:', response.error);
          if (response.imageId) {
            setImages(prev => prev.map(img => 
              img.id === response.imageId 
                ? { ...img, status: 'error' }
                : img
            ));
          } else {
            setIsProcessing(false);
          }
          break;
      }
    };
    
    worker.onerror = (error) => {
      console.error('Worker error:', error);
      setIsProcessing(false);
    };
    
    return () => {
      worker.terminate();
    };
  }, []);

  // Estimate savings when quality or format changes
  useEffect(() => {
    if (images.length === 0) {
      setEstimatedSavings(null);
      return;
    }
    
    const totalOriginal = images.reduce((sum, img) => sum + img.originalSize, 0);
    
    // Simple estimation based on quality
    let estimatedRatio = quality / 100;
    if (targetFormat === 'image/webp') {
      estimatedRatio *= 0.7; // WebP is typically 30% smaller
    } else if (targetFormat === 'image/png') {
      estimatedRatio *= 1.2; // PNG may be larger for photos
    }
    
    const estimatedSize = Math.round(totalOriginal * estimatedRatio);
    const savings = totalOriginal - estimatedSize;
    const percent = totalOriginal > 0 ? Math.round((savings / totalOriginal) * 100) : 0;
    
    setEstimatedSavings({
      size: savings > 0 ? savings : 0,
      percent: percent > 0 ? percent : 0
    });
  }, [images, quality, targetFormat]);

  const handleFiles = useCallback((files: FileList | File[]) => {
    const fileArray = Array.from(files);
    const imageFiles = fileArray.filter(file => file.type.startsWith('image/'));
    
    if (imageFiles.length === 0) {
      alert('请选择图片文件');
      return;
    }
    
    // Limit to 50 images
    const newImages: ImageFile[] = [];
    const maxToAdd = Math.min(imageFiles.length, 50 - images.length);
    
    for (let i = 0; i < maxToAdd; i++) {
      const file = imageFiles[i];
      const id = `img-${Date.now()}-${i}`;
      
      newImages.push({
        id,
        file,
        name: file.name,
        preview: URL.createObjectURL(file),
        originalSize: file.size,
        status: 'pending'
      });
    }
    
    setImages(prev => [...prev, ...newImages]);
  }, [images.length]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  }, [handleFiles]);

  const handleFileInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      handleFiles(e.target.files);
    }
  }, [handleFiles]);

  const removeImage = useCallback((id: string) => {
    setImages(prev => {
      const img = prev.find(i => i.id === id);
      if (img) {
        URL.revokeObjectURL(img.preview);
      }
      return prev.filter(i => i.id !== id);
    });
  }, []);

  const clearAll = useCallback(() => {
    images.forEach(img => URL.revokeObjectURL(img.preview));
    setImages([]);
    setProgress(0);
  }, [images]);

  const processImages = useCallback(async () => {
    if (images.length === 0 || !workerRef.current) return;
    
    setIsProcessing(true);
    setProgress(0);
    
    // Reset all images status
    setImages(prev => prev.map(img => ({ ...img, status: 'pending', processedBuffer: undefined, processedSize: undefined })));
    
    // Prepare data for worker
    const imagesForWorker: Array<{ id: string; name: string; buffer: ArrayBuffer; type: string }> = [];
    
    for (const img of images) {
      const buffer = await img.file.arrayBuffer();
      imagesForWorker.push({
        id: img.id,
        name: img.name,
        buffer,
        type: img.file.type
      });
    }
    
    // Send to worker
    const config: ProcessConfig = {
      quality,
      format: targetFormat
    };
    
    workerRef.current.postMessage({
      type: 'process',
      images: imagesForWorker,
      config
    } as WorkerMessage);
    
  }, [images, quality, targetFormat]);

  const downloadSingle = useCallback((image: ImageFile) => {
    if (!image.processedBuffer) return;
    
    const blob = new Blob([image.processedBuffer], { type: targetFormat });
    const url = URL.createObjectURL(blob);
    
    const extension = getFileExtension(targetFormat);
    const baseName = getFileNameWithoutExtension(image.name);
    const newName = `${baseName}.${extension}`;
    
    const a = document.createElement('a');
    a.href = url;
    a.download = newName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [targetFormat]);

  const downloadAllAsZip = useCallback(async () => {
    const processedImages = images.filter(img => img.processedBuffer);
    if (processedImages.length === 0) {
      alert('没有已处理的图片可供下载');
      return;
    }
    
    const zip = new JSZip();
    
    const extension = getFileExtension(targetFormat);
    
    for (const img of processedImages) {
      if (!img.processedBuffer) continue;
      
      const baseName = getFileNameWithoutExtension(img.name);
      const newName = `${baseName}.${extension}`;
      
      zip.file(newName, img.processedBuffer);
    }
    
    const content = await zip.generateAsync({ 
      type: 'blob',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });
    
    const url = URL.createObjectURL(content);
    const a = document.createElement('a');
    a.href = url;
    a.download = `processed-images-${Date.now()}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [images, targetFormat]);

  const processedCount = images.filter(img => img.processedBuffer).length;
  const hasProcessedImages = processedCount > 0;

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <header className="bg-white shadow-sm border-b border-gray-200">
        <div className="max-w-7xl mx-auto px-4 py-4 sm:px-6 lg:px-8">
          <h1 className="text-2xl font-bold text-gray-900">图片处理工具</h1>
          <p className="text-sm text-gray-500 mt-1">批量压缩、格式转换，Web Worker 后台处理不卡顿</p>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
        {/* Upload Area */}
        <div
          className={`border-2 border-dashed rounded-lg p-8 text-center transition-all duration-200 ${
            isDragging 
              ? 'border-blue-500 bg-blue-50' 
              : 'border-gray-300 bg-white hover:border-gray-400'
          }`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <div className="space-y-4">
            <div className="flex justify-center">
              <svg
                className={`w-12 h-12 ${isDragging ? 'text-blue-500' : 'text-gray-400'}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
                />
              </svg>
            </div>
            <div>
              <p className="text-lg font-medium text-gray-700">
                拖拽图片到此处，或
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-blue-600 hover:text-blue-700 font-medium ml-1"
                >
                  点击选择文件
                </button>
              </p>
              <p className="text-sm text-gray-500 mt-1">
                支持 JPG、PNG、WebP 格式，最多 50 张图片
              </p>
              {images.length > 0 && (
                <p className="text-sm text-blue-600 mt-2">
                  已选择 {images.length} 张图片
                </p>
              )}
            </div>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*"
            onChange={handleFileInputChange}
            className="hidden"
          />
        </div>

        {/* Controls */}
        {images.length > 0 && (
          <div className="mt-6 bg-white rounded-lg shadow-sm border border-gray-200 p-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">处理设置</h2>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Quality Slider */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  压缩质量: {quality}%
                </label>
                <input
                  type="range"
                  min="1"
                  max="100"
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer disabled:opacity-50"
                  disabled={isProcessing}
                />
                <div className="flex justify-between text-xs text-gray-500 mt-1">
                  <span>低质量 (小文件)</span>
                  <span>高质量 (大文件)</span>
                </div>
              </div>

              {/* Format Selection */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  输出格式
                </label>
                <div className="flex space-x-3">
                  <button
                    type="button"
                    onClick={() => setTargetFormat('image/jpeg')}
                    disabled={isProcessing}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                      targetFormat === 'image/jpeg'
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50'
                    }`}
                  >
                    JPG
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetFormat('image/png')}
                    disabled={isProcessing}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                      targetFormat === 'image/png'
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50'
                    }`}
                  >
                    PNG
                  </button>
                  <button
                    type="button"
                    onClick={() => setTargetFormat('image/webp')}
                    disabled={isProcessing}
                    className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                      targetFormat === 'image/webp'
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-50'
                    }`}
                  >
                    WebP
                  </button>
                </div>
              </div>
            </div>

            {/* Estimated Savings */}
            {estimatedSavings && (
              <div className="mt-4 p-3 bg-green-50 rounded-lg border border-green-200">
                <p className="text-sm text-green-700">
                  <span className="font-medium">预计节省: </span>
                  {formatSize(estimatedSavings.size)} ({estimatedSavings.percent}%)
                </p>
              </div>
            )}

            {/* Progress Bar */}
            {isProcessing && (
              <div className="mt-4">
                <div className="flex justify-between text-sm text-gray-600 mb-1">
                  <span>处理中...</span>
                  <span>{progress}%</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-3">
                  <div
                    className="bg-blue-600 h-3 rounded-full transition-all duration-300 ease-out"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Action Buttons */}
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={processImages}
                disabled={isProcessing || images.length === 0}
                className="px-6 py-2 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                开始处理
              </button>
              
              {isProcessing && (
                <button
                  type="button"
                  onClick={() => {
                    if (workerRef.current) {
                      workerRef.current.postMessage({ type: 'cancel' } as WorkerMessage);
                    }
                    setIsProcessing(false);
                  }}
                  className="px-6 py-2 bg-red-600 text-white rounded-lg font-medium hover:bg-red-700 transition-colors"
                >
                  取消处理
                </button>
              )}
              
              {hasProcessedImages && (
                <button
                  type="button"
                  onClick={downloadAllAsZip}
                  disabled={isProcessing}
                  className="px-6 py-2 bg-green-600 text-white rounded-lg font-medium hover:bg-green-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  下载 ZIP ({processedCount} 张)
                </button>
              )}
              
              <button
                type="button"
                onClick={clearAll}
                disabled={isProcessing}
                className="px-6 py-2 bg-gray-100 text-gray-700 rounded-lg font-medium hover:bg-gray-200 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                清空全部
              </button>
            </div>
          </div>
        )}

        {/* Image Grid */}
        {images.length > 0 && (
          <div className="mt-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">
              图片列表 ({images.length} 张)
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {images.map((image) => (
                <div
                  key={image.id}
                  className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden group"
                >
                  {/* Preview */}
                  <div className="relative aspect-square bg-gray-100">
                    <img
                      src={image.preview}
                      alt={image.name}
                      className="w-full h-full object-contain"
                    />
                    
                    {/* Status Indicator */}
                    {image.status === 'processing' && (
                      <div className="absolute inset-0 bg-black bg-opacity-50 flex items-center justify-center">
                        <div className="w-8 h-8 border-4 border-white border-t-transparent rounded-full animate-spin" />
                      </div>
                    )}
                    
                    {image.status === 'done' && (
                      <div className="absolute top-2 right-2 w-6 h-6 bg-green-500 rounded-full flex items-center justify-center">
                        <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                        </svg>
                      </div>
                    )}
                    
                    {image.status === 'error' && (
                      <div className="absolute top-2 right-2 w-6 h-6 bg-red-500 rounded-full flex items-center justify-center">
                        <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </div>
                    )}
                    
                    {/* Remove Button */}
                    <button
                      type="button"
                      onClick={() => removeImage(image.id)}
                      disabled={isProcessing}
                      className="absolute top-2 left-2 w-6 h-6 bg-red-500 hover:bg-red-600 rounded-full flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity disabled:opacity-50"
                    >
                      <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                  
                  {/* Info */}
                  <div className="p-3">
                    <p className="text-xs font-medium text-gray-900 truncate" title={image.name}>
                      {image.name}
                    </p>
                    <p className="text-xs text-gray-500 mt-1">
                      原始: {formatSize(image.originalSize)}
                    </p>
                    {image.processedSize !== undefined && (
                      <p className="text-xs text-green-600">
                        处理后: {formatSize(image.processedSize)}
                        <span className="text-gray-400 ml-1">
                          (-{Math.round(((image.originalSize - image.processedSize) / image.originalSize) * 100)}%)
                        </span>
                      </p>
                    )}
                    
                    {/* Download Button */}
                    {image.processedBuffer && (
                      <button
                        type="button"
                        onClick={() => downloadSingle(image)}
                        className="mt-2 w-full px-3 py-1 bg-blue-50 text-blue-600 rounded text-xs font-medium hover:bg-blue-100 transition-colors"
                      >
                        下载
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="mt-8 border-t border-gray-200 bg-white">
        <div className="max-w-7xl mx-auto px-4 py-4 sm:px-6 lg:px-8">
          <p className="text-center text-sm text-gray-500">
            使用 Canvas API + Web Worker 进行客户端图片处理，所有操作均在本地完成，不会上传到服务器
          </p>
        </div>
      </footer>
    </div>
  );
};

export default App;
