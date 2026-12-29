import './style.css';

const app = document.querySelector<HTMLDivElement>('#app');

if (app) {
  app.innerHTML = `
    <p class="eyebrow">FileSure Take-Home</p>
    <h1>Company Search</h1>
    <p class="lede">
      Environment setup is live. Search over the 600-company dataset is coming next.
    </p>
  `;
}
