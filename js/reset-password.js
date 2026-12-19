// Reset password: works two ways —
// 1) Reset link from email (?token=... in the address): code fields hidden.
// 2) Manual: admin email + 6-digit verification code.
const params = new URLSearchParams(location.search);
const token = params.get('token') || '';
if (token) {
  document.getElementById('codeFields').classList.add('hidden');
  document.getElementById('resetIntro').textContent =
    'Your reset link was accepted. Choose a new password below.';
} else {
  const savedEmail = sessionStorage.getItem('ibssResetEmail');
  if (savedEmail) document.getElementById('resetEmail').value = savedEmail;
}

document.getElementById('resetForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('resetEmail').value.trim();
  const code = document.getElementById('resetCode').value.trim();
  const newPassword = document.getElementById('newPassword').value;
  const confirmPassword = document.getElementById('confirmPassword').value;
  const errorBox = document.getElementById('resetError');
  const successBox = document.getElementById('resetSuccess');
  const button = document.getElementById('resetSubmit');
  errorBox.classList.add('hidden');
  successBox.classList.add('hidden');
  if (newPassword !== confirmPassword) {
    errorBox.textContent = 'The two passwords do not match.';
    errorBox.classList.remove('hidden');
    return;
  }
  button.disabled = true;
  button.textContent = 'Updating...';
  try {
    const res = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, email, code, newPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not reset the password. Try again.');
    successBox.textContent = data.message + ' Taking you to login...';
    successBox.classList.remove('hidden');
    setTimeout(() => { location.href = 'login.html'; }, 1400);
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.classList.remove('hidden');
    button.disabled = false;
    button.textContent = 'Set New Password';
  }
});
