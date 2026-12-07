import Image from 'next/image'

export function FeatureImage({
  image,
  caption,
  sizes,
  priority = false,
}: {
  image: { src: string; alt: string }
  caption: string
  sizes: string
  priority?: boolean
}) {
  return (
    <figure className="marketing-card marketing-feature-image">
      <Image src={image.src} alt={image.alt} fill sizes={sizes} priority={priority} />
      <figcaption>{caption}</figcaption>
    </figure>
  )
}
