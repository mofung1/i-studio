import type { CommerceTaskType } from './contracts'

export interface CreationExample {
  title: string
  tag?: string
  prompt: string
  preview?: { src: string; position?: string }
}
export const generalCreationExamples: CreationExample[] = [
  {
    title: '阳光玻璃温室大棚',
    tag: '空间建筑',
    prompt:
      '阳光透过穹顶玻璃洒进现代植物温室，室内生长着茂密的橄榄树与蕨类植物，地面有静水池倒影，建筑空间摄影，柔和自然光影，不出现文字。',
    preview: { src: '/images/marketing/hero/future-conservatory.webp', position: '50% 45%' },
  },
  {
    title: '琥珀玻璃香水静物',
    tag: '电商静物',
    prompt:
      '复古琥珀色玻璃香水瓶放在阳光斑驳的天然洞石台面上，柔和自然光穿过树叶投下细腻阴影，极简商业静物摄影，高清材质质感，不出现多余文字。',
    preview: { src: '/images/marketing/ecommerce/amber-perfume.webp', position: '50% 48%' },
  },
  {
    title: '微缩沿海小镇插画',
    tag: '微缩插画',
    prompt:
      '午后阳光下的地中海沿海小镇，错落有致的粉彩房屋与鲜花街道，一只黄色小机器人骑着薄荷绿踏板车穿过海边小路，手作微缩 3D 质感，温暖明亮，不出现文字。',
    preview: { src: '/images/marketing/hero/coastal-creator-2x.webp', position: '50% 50%' },
  },
  {
    title: '极简时尚杂志人像',
    tag: '时尚人像',
    prompt:
      '身穿极简浅色廓形西装外套的女性站在柔和自然光影的清水混凝土墙前，细腻胶片肤质与高级构图，时尚杂志大片质感，背景简洁干净，不出现文字。',
    preview: { src: '/images/marketing/hero/editorial-fashion.webp', position: '50% 25%' },
  },
]
const commerceExamples: Record<CommerceTaskType, CreationExample[]> = {
  'product-main': [
    {
      title: '简洁商品主图',
      prompt:
        '保留上传商品的外形、颜色、包装与文字，使用干净浅色背景与柔和棚拍光，商品居中，突出轮廓和质感，不添加未提供的卖点或道具。',
    },
    {
      title: '自然光场景',
      prompt:
        '保留上传商品的细节，将商品放在简洁的窗边台面上，使用自然光与柔和叶影，背景虚化，不遮挡商品，不新增包装文字。',
    },
  ],
  'detail-page': [
    {
      title: '细节与使用场景',
      prompt:
        '围绕上传商品制作风格统一的详情素材，展示整体外观、已有细节与适用场景。保留商品原貌，只使用我提供的真实信息，不虚构材质、规格、认证或功效。',
    },
  ],
  'viral-recreate': [
    {
      title: '借鉴构图与光影',
      prompt:
        '参考构图图的主体位置、留白与光线方向，使用上传商品重新创作。保留商品的形状、颜色及包装文字，不复制参考图中的商标、文案或其他商品。',
    },
  ],
  'product-retouch': [
    {
      title: '干净通透',
      prompt:
        '清理商品表面的灰尘与背景杂物，校正曝光和白平衡，保持真实颜色、轮廓和包装文字，避免过度磨皮与变形。',
    },
    {
      title: '突出材质',
      prompt:
        '适度改善商品的光影层次与材质细节，减轻刺眼反光，保留真实纹理、颜色和结构，不改变品牌标记与文字。',
    },
  ],
  'clothing-set': [
    {
      title: '干净棚拍',
      prompt:
        '使用干净浅色背景与柔和棚拍光，保留服装的真实颜色、款式、印花和标记，突出领口、袖口与面料纹理，整组光线与色调一致。',
    },
    {
      title: '自然光展示',
      prompt:
        '以简洁的自然光场景展示上传服装，避免复杂背景和遮挡，保持服装的版型、颜色、印花与细节，各张图片的光线和氛围统一。',
    },
  ],
}

export function creationExamples(mode: 'general' | 'commerce', task: CommerceTaskType) {
  return mode === 'general' ? generalCreationExamples : commerceExamples[task]
}
