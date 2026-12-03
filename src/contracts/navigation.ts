export interface NavigationItem {
  id: string;
  label: string;
  parents: string[];
  url?: string;
  sourceUrl: string;
  kind: "menu" | "link";
  pageId?: string;
  ignored?: boolean;
  reason: string;
}
export interface VersionNavigation {
  items: NavigationItem[];
  visitedUrls: string[];
  confirmed: boolean;
  updatedAt: string;
  progress?: {
    status: "running" | "done" | "failed";
    message: string;
    completed: number;
    total: number;
  };
}
