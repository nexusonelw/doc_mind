/**
 * Mock for node-llama-cpp
 */

export class LlamaModel {
  private modelPath: string;
  private disposed: boolean = false;

  constructor(options: { modelPath: string; gpuLayers?: number }) {
    this.modelPath = options.modelPath;
  }

  async createContext(options?: { contextSize?: number; batchSize?: number }): Promise<LlamaContext> {
    if (this.disposed) {
      throw new Error('Model is disposed');
    }
    return new LlamaContext(this, options);
  }

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  isDisposed(): boolean {
    return this.disposed;
  }
}

export class LlamaContext {
  private model: LlamaModel;
  private options: any;
  private disposed: boolean = false;
  private sequence: LlamaContextSequence;

  constructor(model: LlamaModel, options?: any) {
    this.model = model;
    this.options = options;
    this.sequence = new LlamaContextSequence(this);
  }

  getSequence(): LlamaContextSequence {
    return this.sequence;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
  }

  isDisposed(): boolean {
    return this.disposed;
  }
}

export class LlamaContextSequence {
  private context: LlamaContext;

  constructor(context: LlamaContext) {
    this.context = context;
  }
}

export class LlamaChatSession {
  private contextSequence: LlamaContextSequence;

  constructor(options: { contextSequence: LlamaContextSequence }) {
    this.contextSequence = options.contextSequence;
  }

  async prompt(
    prompt: string,
    options?: {
      maxTokens?: number;
      temperature?: number;
      topP?: number;
      topK?: number;
      repeatPenalty?: number;
      onToken?: (token: string) => void;
    }
  ): Promise<string> {
    const mockResponse = `Mock response for: ${prompt.substring(0, 50)}...`;
    
    // Simulate token generation
    if (options?.onToken) {
      for (const char of mockResponse) {
        options.onToken(char);
      }
    }

    return mockResponse;
  }
}

// Default export
export default {
  LlamaModel,
  LlamaContext,
  LlamaContextSequence,
  LlamaChatSession,
};
