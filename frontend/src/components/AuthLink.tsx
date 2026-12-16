import type { AnchorHTMLAttributes, MouseEvent } from 'react'

type AuthLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string
}

export default function AuthLink({ href, onClick, target, ...props }: AuthLinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      target === '_blank'
    ) return

    const nextUrl = new URL(href, window.location.href)
    if (nextUrl.origin !== window.location.origin) return

    event.preventDefault()
    window.history.pushState({}, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }

  return <a href={href} target={target} onClick={handleClick} {...props} />
}
