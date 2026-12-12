import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';

const MD_LINK = /\]\((https?:\/\/[^)\s]+)\)/g;
const BARE_URL = /https?:\/\/[^\s)<>\]"']+/g;

/** Unique http(s) links in a message, in order of appearance (markdown links first-class). */
function extractLinks(content: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string) => {
    const url = raw.replace(/[.,;:!?]+$/, '');
    if (!seen.has(url)) {
      seen.add(url);
      out.push(url);
    }
  };
  for (const m of content.matchAll(MD_LINK)) add(m[1]);
  for (const m of content.matchAll(BARE_URL)) add(m[0]);
  return out;
}

/** "Open all N links" - one click opens each link in its own tab. */
export function OpenAllLinks({ content }: { content: string }) {
  const links = extractLinks(content);
  if (links.length < 2) return null;

  const openAll = () => {
    let opened = 0;
    for (const url of links) {
      // 'noopener' would make window.open always return null, hiding whether the tab was blocked.
      const w = window.open(url, '_blank');
      if (w !== null) {
        opened += 1;
        w.opener = null;
      }
    }
    if (opened < links.length) {
      toast.message(
        `Your browser opened ${opened} of ${links.length} tabs. Allow pop-ups for this site, then click again.`
      );
    }
  };

  return (
    <button
      type="button"
      onClick={openAll}
      className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-black/10 dark:border-white/15 px-3 py-1 text-xs font-medium text-[#0d0d0d] dark:text-[#ececec] hover:bg-black/5 dark:hover:bg-white/10"
    >
      <ExternalLink className="w-3.5 h-3.5" />
      <span>Open all {links.length} links in new tabs</span>
    </button>
  );
}
