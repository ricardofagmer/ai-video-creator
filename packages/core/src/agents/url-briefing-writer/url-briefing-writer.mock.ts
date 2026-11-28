import { type UrlBriefing, type UrlBriefingWriterInput } from '@studio/shared/briefings';

const NAME_MAX_CHARS = 80;

/**
 * Stand-in briefing of mock mode (ADR 0002 "Mock by default"): built from the page title only, no
 * connection opens and nothing is spent. Every field starts with "Simulado" so a mock briefing can
 * never pass for one a model wrote.
 */
export function mockUrlBriefing(input: UrlBriefingWriterInput): UrlBriefing {
  const name = input.title.replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX_CHARS) || 'produto sem nome';
  return {
    productName: `Simulado: ${name}`,
    summary: 'Simulado: resumo de exemplo; nenhum modelo leu esta página. Ative o provedor Claude para um briefing real.',
    audience: 'Simulado: público de exemplo.',
    features: ['Simulado: primeira funcionalidade de exemplo.', 'Simulado: segunda funcionalidade de exemplo.'],
    storyBeats: ['Simulado: abertura com o problema.', 'Simulado: demonstração do produto.', 'Simulado: chamada final.'],
    callToAction: 'Simulado: conheça o produto.',
    suggestedTopic: `Simulado: vídeo de apresentação de ${name}`.slice(0, 300),
  };
}
