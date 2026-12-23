/** A nav destination is active on its own route and on everything under it ("/settings" and "/settings/", "/groceries/p1"). */
export function isActive(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/");
}
