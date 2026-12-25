

<style>
.markdown-body table {min-width: 100%;width: 100%;display: table;}
thead {min-width: 100%;width: 100%;}
th {min-width: 60%;width: 60%;}
th:last-child {min-width: 20%;width: 20%;}
th:first-child {min-width: 20%;width: 20%;}
</style>



# Scout Report - Spike Bg - 2026-12-20

## Summary

| <span style="color:green">Crate</span> | <span style="color:green">Status</span> | <span style="color:green">Critical</span> | <span style="color:green">Medium</span> | <span style="color:green">Minor</span> | <span style="color:green">Enhancement</span> | 
| - | - | - | - | - | - | 
| bg_cometkit | Analyzed | 1 | 3 | 0 | 1 | 


Issues found:



- [Soroban Version](#soroban-version) (1 results) (Enhancement)

- [Incorrect Exponentiation](#incorrect-exponentiation) (1 results) (Critical)

- [Dos Unbounded Operation](#dos-unbounded-operation) (1 results) (Medium)

- [Unsafe Unwrap](#unsafe-unwrap) (2 results) (Medium)



## Best Practices



### Soroban Version

**Impact:** Enhancement

**Issue:** Use the latest version of Soroban

**Description:** Using a older version of Soroban can be dangerous, as it may have bugs or security issues. Use the latest version available.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/soroban-version)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 0 | contracts | [lib.rs:1:1 - 1:1](contracts/cometkit/src/lib.rs) |



## Arithmetic



### Incorrect Exponentiation

**Impact:** Critical

**Issue:** '^' It is not an exponential operator. It is a bitwise XOR.

**Description:** '^' It is not an exponential operator. It is a bitwise XOR.

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/incorrect-exponentiation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 1 | contracts | [lib.rs:112:9 - 112:25](contracts/cometkit/src/lib.rs) |



## DoS



### Dos Unbounded Operation

**Impact:** Medium

**Issue:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided

**Description:** In order to prevent a single transaction from consuming all the gas in a block, unbounded operations must be avoided. This includes loops that do not have a bounded number of iterations, and recursive calls.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/soroban/dos-unbounded-operation)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 4 | contracts | [lib.rs:97:9 - 106:10](contracts/cometkit/src/lib.rs) |



## Error Handling



### Unsafe Unwrap

**Impact:** Medium

**Issue:** Unsafe usage of `unwrap`

**Description:** This vulnerability class pertains to the inappropriate usage of the unwrap method in Rust, which is commonly employed for error handling. The unwrap method retrieves the inner value of an Option or Result, but if an error or None occurs, it triggers a panic and crashes the program.    

[**Learn More**](https://coinfabrik.github.io/scout-audit/docs/detectors/rust/unsafe-unwrap)

#### Findings

| ID  | Package | File Location |
| --- | ------- | ------------- |
| 2 | contracts | [lib.rs:88:38 - 88:92](contracts/cometkit/src/lib.rs) |
| 3 | contracts | [lib.rs:89:41 - 89:98](contracts/cometkit/src/lib.rs) |


