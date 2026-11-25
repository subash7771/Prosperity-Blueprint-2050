function bindNijilootReportForm(form, onSaved) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const title = form.querySelector('#nijiloot-title').value.trim();
    const category = form.querySelector('#nijiloot-category').value;
    const location = form.querySelector('#nijiloot-location').value.trim();
    const details = form.querySelector('#nijiloot-details').value.trim();
    const submit = form.querySelector('.nijiloot-submit');
    const status = form.querySelector('#nijiloot-status');
    const nepali = document.documentElement.lang === 'ne';
    if (!title || !location || !details) {
      status.textContent = nepali ? 'सबै आवश्यक विवरण भर्नुहोस्।' : 'Complete all required fields.';
      return;
    }
    submit.disabled = true;
    status.textContent = nepali ? 'सुरक्षित रूपमा पठाउँदै…' : 'Saving securely…';
    try {
      const response = await fetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ title, category, location, details })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to save report.');
      form.reset();
      status.textContent = nepali
        ? `उजुरी सुरक्षित भयो। समीक्षा reference: ${data.publicId}`
        : `Report saved securely. Review reference: ${data.publicId}`;
      if (onSaved) await onSaved();
    } catch (error) {
      status.textContent = (nepali ? 'उजुरी पठिएन: ' : 'Report not saved: ') + error.message;
    } finally {
      submit.disabled = false;
    }
  });
}
