#!/bin/sh
# Certificado autofirmado SOLO para localhost (no es una autoridad certificadora:
# no puede firmar otros certificados). Válido 397 días.
set -eu
cd "$(dirname "$0")/.."
mkdir -p certs
if [ -f certs/localhost.crt ]; then
  echo "Ya existe certs/localhost.crt"
  openssl x509 -in certs/localhost.crt -noout -subject -enddate
  exit 0
fi
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 397 \
  -keyout certs/localhost.key -out certs/localhost.crt \
  -subj "/CN=localhost/O=Anonimizador (desarrollo)" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:::1" \
  -addext "basicConstraints=critical,CA:FALSE" \
  -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
  -addext "extendedKeyUsage=serverAuth" 2>/dev/null
chmod 600 certs/localhost.key
echo "Creado certs/localhost.crt"
openssl x509 -in certs/localhost.crt -noout -subject -enddate
