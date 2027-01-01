<script lang="ts">
  import { snapToObjects } from '../../stores/objectSelectTool';
  import PanelHeader from './PanelHeader.svelte';

  interface Props {
    onClose: () => void;
  }

  let { onClose }: Props = $props();
</script>

<div>
  <PanelHeader title="Select objects" {onClose} />

  <p class="text-xs text-neutral-500 dark:text-neutral-400">
    Drag a box over the page to select every signature, text box, shape, and image it touches. Hold Shift to add to the
    selection. With any tool, holding Alt while you drag does the same.
  </p>

  <label class="mt-4 flex cursor-pointer items-start gap-2">
    <input
      type="checkbox"
      class="mt-0.5 h-4 w-4 rounded border-neutral-300 text-blue-600 dark:border-neutral-600"
      bind:checked={$snapToObjects}
    />
    <span>
      <span class="block text-sm text-neutral-700 dark:text-neutral-200">Snap to objects</span>
      <span class="block text-xs text-neutral-500 dark:text-neutral-400">
        While you drag, objects line up with each other's edges and centers and with the page's.
      </span>
    </span>
  </label>
</div>
