// Forgot password: ask the server to email a verification code + reset link.
document.getElementById('forgotForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('forgotEmail').value.trim();
  const errorBox = document.getElementById('forgotError');
  const successBox = document.getElementById('forgotSuccess');
  const button = document.getElementById('forgotSubmit');
  errorBox.classList.add('hidden');
  successBox.classList.add('hidden');
  button.disabled = true;
  button.textContent = 'Sending...';
  try {
    const res = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not send the code. Try again.');
    successBox.textContent = data.message + ' Then enter the code on the Reset Password page.';
    successBox.classList.remove('hidden');
    sessionStorage.setItem('ibssResetEmail', email);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
  } finally {
    button.disabled = false;
    button.textContent = 'Send Verification Code';
  }
});
