import Badge from '@app/components/Common/Badge';
import useMenuLinks from '@app/components/Layout/useMenuLinks';
import { Permission, useUser } from '@app/hooks/useUser';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { cloneElement } from 'react';

interface SideRailProps {
  pendingRequestsCount: number;
  openIssuesCount: number;
}

/**
 * Narrow menu for folding phones. The styles in globals.css decide when it
 * takes the place of the bottom menu and the sidebar.
 */
const SideRail = ({ pendingRequestsCount, openIssuesCount }: SideRailProps) => {
  const router = useRouter();
  const { hasPermission } = useUser();
  const menuLinks = useMenuLinks();

  const countFor = (href: string): number => {
    if (href === '/requests' && hasPermission(Permission.MANAGE_REQUESTS)) {
      return pendingRequestsCount;
    }
    if (href === '/issues' && hasPermission(Permission.MANAGE_ISSUES)) {
      return openIssuesCount;
    }
    return 0;
  };

  return (
    <nav className="side-rail hide-scrollbar" data-testid="side-rail">
      {menuLinks.map((link) => {
        const isActive = !!router.pathname.match(link.activeRegExp);
        const count = countFor(link.href);

        return (
          <Link
            key={`side-rail-link-${link.href}`}
            href={link.href}
            aria-current={isActive ? 'page' : undefined}
          >
            {cloneElement(isActive ? link.svgIconSelected : link.svgIcon, {
              className: 'h-5 w-5',
            })}
            <span className="side-rail-label">{link.content}</span>
            {count > 0 && (
              <span className="absolute left-1/2 top-0 ml-1">
                <Badge className="flex h-4 min-w-[1rem] items-center justify-center border-indigo-500 bg-gradient-to-br from-indigo-600 to-purple-600 !px-1 !py-0 text-[9px]">
                  {count > 99 ? '99+' : count}
                </Badge>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
};

export default SideRail;
