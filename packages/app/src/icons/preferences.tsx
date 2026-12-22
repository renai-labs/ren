import type { ReactNode } from "react"

function solid(children: ReactNode) {
  function Icon(props: { className?: string | undefined }) {
    return (
      <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden className={props.className}>
        {children}
      </svg>
    )
  }
  return Icon
}

const bars = (start: number, length: number) =>
  solid([4.25, 9.25, 14.25].map((y) => <rect key={y} x={start} y={y} width={length} height={1.5} rx={0.75} />))

const activity = (start: number) =>
  solid(
    <>
      <rect x={start} y={4} width={6} height={3} rx={1.5} />
      <rect x={2} y={9.5} width={16} height={7} rx={2} />
    </>,
  )

const letter = (size: number) =>
  solid(
    <path
      fillRule="evenodd"
      transform={`translate(10 10) scale(${size}) translate(-10 -10)`}
      d="M8.6 3h2.8l5.1 14h-2.75l-1.05-3.1H7.3L6.25 17H3.5L8.6 3Zm-.55 8.6h3.9L10 5.85 8.05 11.6Z"
    />,
  )

export const IconWidthComfortable = bars(5, 10)
export const IconWidthWide = bars(2, 16)
export const IconActivityLeft = activity(2)
export const IconActivityCenter = activity(7)
export const IconActivityRight = activity(12)
export const IconLetter = letter(1)
export const IconLetterSmall = letter(0.6)
export const IconLetterMedium = letter(0.75)
export const IconLetterLarge = letter(0.9)
export const IconLetterLarger = letter(1.05)
