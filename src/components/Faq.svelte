<script lang="ts">
  // Front-page FAQ. Plain <details> elements: no script, keyboard
  // accessible, and each answer opens in place.

  interface Question {
    q: string;
    a: string[];
  }

  const questions: Question[] = [
    {
      q: 'Are my files uploaded anywhere?',
      a: [
        'No. RayPDF has no server. Your PDFs are opened, edited, and saved entirely inside your browser, and nothing is sent anywhere.',
      ],
    },
    {
      q: 'How is RayPDF different from other online PDF tools?',
      a: [
        'Many online tools do one job at a time: you upload a file, run one tool, download the result, and upload it again for the next tool. In RayPDF you sign, fill, mark up, redact, edit and crop pages, add page numbers and a header or footer, and compress the same open document, and save once when you are done. Every change can be undone until then.',
        'And your files never leave your device. There is no upload and no server, so nothing waits on a connection and nobody else ever has a copy.',
      ],
    },
    {
      q: 'Is RayPDF free? Do I need an account?',
      a: ['It is free, with no account, no sign-up, and no limits on how many files you edit.'],
    },
    {
      q: 'Is a signature added with RayPDF legally binding?',
      a: [
        'RayPDF places an image of your handwritten signature, much like signing a printed page and scanning it. Whether that is accepted depends on where you are and who you send it to.',
        'It is not a certificate-based digital signature. If you need one, use a tool built on PKI.',
      ],
    },
    {
      q: 'What does the watermark on my signature do?',
      a: [
        'RayPDF writes details such as your name, the document name, and the date into the signature image itself. If someone copies the signature out of the PDF, those details come with it, so it is harder to reuse on another document unnoticed.',
        'You choose the text, position, size, and opacity in the Signature panel.',
        "There is also a second watermark you can't see, holding part of the document's ID and the time it was saved. If the signature turns up in another PDF, Verify it can tell that it was made for a different document. It is a strong hint rather than proof: someone determined can remove it.",
      ],
    },
    {
      q: 'Where is my signature stored?',
      a: [
        "In your browser's own storage on this device, so it's ready next time. It isn't synced anywhere. Delete it from the Signature panel at any time; clearing your browser's site data removes it too.",
      ],
    },
    {
      q: 'Does redaction really remove the content?',
      a: [
        'Yes. When you save, the areas you redacted are removed from the file, not just covered with a black box, so the text underneath cannot be copied or recovered from the saved PDF.',
      ],
    },
    {
      q: 'Can I edit the text that is already in a PDF?',
      a: [
        'Not yet. You can add your own text boxes, fill in form fields, and highlight, underline, or strike through existing text. To change a few words, a text box with a white background placed over them works well.',
      ],
    },
    {
      q: 'Can RayPDF read the text in a scanned PDF?',
      a: [
        'Yes. Click Recognize text in the bottom toolbar, or right-click a page. You can recognize the current page, every scanned page, or drag a rectangle around just the text you want and copy it. RayPDF reads the words on the scanned pages and adds them as invisible text, so you can search, select, and copy them, and the saved PDF is searchable in other readers too.',
        'It reads English, Indonesian, Malay, Dutch, French, German, Italian, Portuguese, and Spanish; pick the language under Language in the same menu.',
        'It runs entirely in your browser. The first time, about 1.5 MB is downloaded to do it, plus 1 to 3 MB for each language you use; after that it works offline. Pages that already have text are left as they are.',
      ],
    },
    {
      q: 'Can I convert a PDF to Word or Markdown?',
      a: [
        'Yes. Open the arrow next to Save and choose Save as Word or Save as Markdown. Paragraphs, headings, bold, and italic are rebuilt from the page, along with anything you added, such as text and form answers.',
        'Markdown opens a preview first, where you pick all pages or just some and keep or drop bold and italic, then save the file or copy it. Headers, footers, and page numbers are left out. Simple tables become Markdown tables; a table with wrapped or merged cells comes out as lines of text.',
        'Scanned pages have no text to convert until you use Recognize text on them.',
      ],
    },
    {
      q: 'Can I turn a Markdown file into a PDF?',
      a: [
        'Yes. Add a .md file the same way you add a PDF, and it opens as a PDF, with its headings, lists, tables, code, and links. Like everything else, the conversion happens in your browser.',
        'Pictures are written as their description, and are not downloaded. Characters outside Western alphabets, such as Chinese or emoji, show as "?", and RayPDF tells you when that happens.',
      ],
    },
    {
      q: 'How much smaller does "Save compressed" make a file?',
      a: [
        'It depends on what is inside. Scanned pages and photos usually shrink a lot, because images are scaled down and re-encoded. A PDF that is mostly text is often already compact and changes little. Text stays sharp and selectable either way.',
      ],
    },
    {
      q: 'Can I add or remove a PDF password?',
      a: [
        'Yes. To add one, open the arrow next to Save and turn on "Require a password to open". Every PDF you save then asks for it. RayPDF never stores the password, so keep it somewhere safe.',
        'To remove one, add the protected PDF and enter its password where its pages would be. Whatever you save from it opens without a password.',
      ],
    },
    {
      q: 'Does it work offline?',
      a: [
        "Yes. After your first visit everything is saved by your browser, so RayPDF opens and works without a connection. You can also install it as an app from your browser's menu.",
        'The one exception is Recognize text: it downloads its files the first time you use it, and works offline from then on.',
      ],
    },
  ];
</script>

<section class="w-full" aria-labelledby="faq-heading">
  <h2 id="faq-heading" class="text-center text-2xl font-bold tracking-tight">FAQs</h2>
  <div
    class="mt-6 divide-y divide-neutral-200 rounded-2xl border border-neutral-200 bg-white shadow-sm
      dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900"
  >
    {#each questions as item (item.q)}
      <details class="group px-5">
        <summary
          class="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-sm font-medium
            [&::-webkit-details-marker]:hidden"
        >
          {item.q}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            class="h-4 w-4 shrink-0 text-neutral-500 dark:text-neutral-400 transition-transform group-open:rotate-180"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <div class="space-y-2 pb-4 text-sm text-neutral-600 dark:text-neutral-400">
          {#each item.a as paragraph}
            <p>{paragraph}</p>
          {/each}
        </div>
      </details>
    {/each}
  </div>
</section>
