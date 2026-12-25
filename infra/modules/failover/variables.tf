variable "environment" {
  type = string
  validation {
    condition     = contains(["staging", "prod"], var.environment)
    error_message = "Use staging or prod."
  }
}
variable "initial_image" { type = string }
variable "mode" {
  type = string
  validation {
    condition     = contains(["standby", "on"], var.mode)
    error_message = "Use standby to rehearse startup, on to serve."
  }
}
variable "instance_profile" { type = string }
variable "role_name" { type = string }
variable "instance_type" { type = string }
variable "ami" { type = string }
variable "log_group" { type = string }
variable "alerts_topic_arn" { type = string }
variable "allocation_id" { type = string }
variable "public_ip" { type = string }
variable "api_security_group_id" { type = string }
variable "public_subnet_ids" {
  type = list(string)
  validation {
    condition     = length(distinct(var.public_subnet_ids)) == 2 && length(var.public_subnet_ids) == 2
    error_message = "Supply the two public subnets in zone order."
  }
}
variable "api_hosts" {
  type = list(string)
  validation {
    condition = length(var.api_hosts) > 0 && alltrue([
      for host in var.api_hosts : can(regex("^(origin[.])?api[.][a-z0-9.-]+$", host))
    ])
    error_message = "Use explicit API hostnames only."
  }
}

variable "capacity" {
  type    = string
  default = "single"
  validation {
    condition     = contains(["single", "warm"], var.capacity)
    error_message = "Use single for replacement on loss or warm for one contender per zone."
  }
}
