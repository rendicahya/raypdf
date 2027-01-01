<script lang="ts">
  import { activeDocument } from '../stores/editor';
  import {
    watermarkText,
    includeDocumentName,
    includeTimestamp,
    watermarkPosition,
    watermarkFontScale,
    watermarkColor,
    watermarkOpacity,
  } from '../stores/watermark';
  import { buildWatermarkLines, fitWatermarkSize, parsePosition, watermarkPadding } from '../lib/watermark/visible';

  // The visible watermark previewed over a signature (in the Signature panel
  // and on the page), laid out as drawVisibleWatermark bakes it into the image
  // on export. HTML rather than a canvas, so it follows the controls at once.

  interface Props {
    /** The signature's size on screen, in pixels. */
    width: number;
    height: number;
  }

  let { width, height }: Props = $props();

  const documentName = $derived($activeDocument?.file.name);
  const lines = $derived(
    buildWatermarkLines({
      customText: $watermarkText,
      includeDocumentName: $includeDocumentName,
      documentName,
      includeTimestamp: $includeTimestamp,
    }),
  );
  const fontSize = $derived(fitWatermarkSize(lines, width, height, height * $watermarkFontScale));
  const align = $derived(parsePosition($watermarkPosition));
  const FLEX = { top: 'flex-start', left: 'flex-start', center: 'center', bottom: 'flex-end', right: 'flex-end' };
</script>

{#if lines.length > 0 && height > 0}
  <div
    data-signature-watermark
    class="pointer-events-none absolute inset-0 flex select-none flex-col overflow-hidden whitespace-nowrap"
    style:font-family="sans-serif"
    style:font-size="{fontSize}px"
    style:line-height="1.2"
    style:color={$watermarkColor}
    style:opacity={$watermarkOpacity}
    style:padding="{watermarkPadding(height)}px"
    style:justify-content={FLEX[align.vertical]}
    style:align-items={FLEX[align.horizontal]}
  >
    {#each lines as line}
      <div>{line}</div>
    {/each}
  </div>
{/if}
