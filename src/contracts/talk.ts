export interface TalkMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  images?: import("./prompt-images.js").PromptImage[];
  status: "complete" | "streaming" | "failed" | "cancelled" | "interrupted";
  error?: string;
}
export interface TalkState {
  releaseId: string;
  messages: TalkMessage[];
}
export interface TalkContext {
  images?: import("./prompt-images.js").PromptImage[];
  prototypeId?: string;
  stage?: string;
}
export interface TalkBridge {
  history(id: string): Promise<TalkState>;
  send(id: string, text: string, context: TalkContext): Promise<void>;
  cancel(id: string): Promise<void>;
  onUpdate(callback: (state: TalkState) => void): () => void;
}
