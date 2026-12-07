// Deterministic integer workload, independent of wall clock and external I/O.
let checksum = 0;
for (let i = 1; i <= 100000; i++) {
  checksum = (checksum + ((i * 31) % 97)) % 2147483647;
}
console.log(checksum);
