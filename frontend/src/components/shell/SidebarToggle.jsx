import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';

/** Collapses or expands the desktop sidebar. Lives in the top bar; phones use the menu button. */
export function SidebarToggle({ collapsed, onToggle }) {
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  return (
    <Button
      variant="ghost"
      size="icon"
      className="-ml-2 hidden shrink-0 lg:inline-flex"
      aria-label={label}
      aria-expanded={!collapsed}
      title={label}
      onClick={onToggle}
    >
      <Icon className="size-[18px]" aria-hidden="true" />
    </Button>
  );
}
