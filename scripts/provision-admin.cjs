console.error('La provisión administrativa por correo y contraseña está deshabilitada.');
console.error('El panel vigente utiliza acceso con Google; este script no contacta Firebase ni modifica cuentas.');
console.error('No existe una operación --provision disponible. Verifica el acceso activo con: npm run verify:admin-access');
process.exitCode = 1;
