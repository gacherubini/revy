# Creates the Python environment (.venv) on a computer without ensurepip: on Ubuntu and Debian it comes in a separate package, python3-venv,
# which only the administrator installs. pip comes from PyPI, at a fixed version checked by sha256 before running.
# Usage: python3 venv-without-pip.py [--system-site-packages] <folder>
import hashlib
import os
import subprocess
import sys
import tempfile
import urllib.request

NOME = "pip-26.3.1-py3-none-any.whl"
URL = "https://files.pythonhosted.org/packages/81/58/267b69da183283de67d6f1567dca30b7725f556a5a96451a096e426097e4/pip-26.3.1-py3-none-any.whl"
SHA256 = "5a08f47025d7d2502ca1434017098ba9ad26ab253cbfde8065aa4accc0d22afb"

*opcoes, pasta = sys.argv[1:]
subprocess.run([sys.executable, "-m", "venv", "--clear", "--without-pip", *opcoes, pasta], check=True)
with urllib.request.urlopen(URL, timeout=60) as r:
    dados = r.read()
if hashlib.sha256(dados).hexdigest() != SHA256:
    sys.exit("O pip baixado não confere com o esperado.")
with tempfile.TemporaryDirectory() as tmp:
    roda = os.path.join(tmp, NOME)
    with open(roda, "wb") as f:
        f.write(dados)
    subprocess.run([os.path.join(pasta, "bin", "python"), os.path.join(roda, "pip"), "install", "--quiet", "--no-index", "--disable-pip-version-check", roda], check=True)
