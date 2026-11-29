from django import forms
from django.contrib import admin
from django.utils import timezone
from django.utils.html import format_html

from .admin_backend import LINKED_USER_PREFIX
from .models import AerrandAdmin, AerrandUser, BusinessVerification

admin.site.site_header = "Aerrand admin"
admin.site.site_title = "Aerrand admin"
admin.site.index_title = "Staff console"


def only_aerrand_admins(request):
    """The admin panel is only for people in the aerrand_admins collection."""
    user = request.user
    return user.is_active and user.is_staff and user.username.startswith(LINKED_USER_PREFIX)


admin.site.has_permission = only_aerrand_admins


class BusinessVerificationForm(forms.ModelForm):
    class Meta:
        model = BusinessVerification
        fields = "__all__"

    def clean(self):
        data = super().clean()
        if data.get("status") in ("rejected", "more_info") and not data.get("message_to_business", "").strip():
            self.add_error("message_to_business", "Tell the business why, or what information you need.")
        return data


@admin.register(BusinessVerification)
class BusinessVerificationAdmin(admin.ModelAdmin):
    form = BusinessVerificationForm
    list_display = ("business_name", "applicant_name", "email", "status", "submitted_at", "reviewed_by")
    list_filter = ("status", "business_type")
    search_fields = ("business_name", "applicant_name", "user__email", "website")
    actions = ["approve_selected"]

    readonly_fields = (
        "email", "linkedin_link", "website_link", "submitted_at", "updated_at", "reviewed_by", "reviewed_at",
        "checks", "notes", "activity",
    )
    fieldsets = (
        ("Decision", {"fields": ("status", "message_to_business", "reviewed_by", "reviewed_at")}),
        ("Review (from the Aerrand admin page)", {"fields": ("checks", "notes", "activity")}),
        ("Applicant", {"fields": ("applicant_name", "applicant_title", "email", "phone", "linkedin_link")}),
        ("Business", {"fields": ("business_name", "website_link", "business_type", "city", "monthly_volume", "description")}),
        ("Dates", {"fields": ("submitted_at", "updated_at")}),
    )

    @admin.display(description="Email", ordering="user__email")
    def email(self, obj):
        return obj.user.email

    @admin.display(description="LinkedIn profile")
    def linkedin_link(self, obj):
        return format_html('<a href="{}" target="_blank" rel="noopener">{}</a>', obj.linkedin_url, obj.linkedin_url)

    @admin.display(description="Website")
    def website_link(self, obj):
        if not obj.website:
            return "-"
        return format_html('<a href="{}" target="_blank" rel="noopener">{}</a>', obj.website, obj.website)

    def mark_reviewed(self, obj, request):
        obj.reviewed_by = request.user.email or request.user.username
        obj.reviewed_at = timezone.now()

    def save_model(self, request, obj, form, change):
        if "status" in form.changed_data:
            self.mark_reviewed(obj, request)
        super().save_model(request, obj, form, change)

    @admin.action(description="Approve selected businesses")
    def approve_selected(self, request, queryset):
        for verification in queryset:
            verification.status = "approved"
            verification.message_to_business = ""
            self.mark_reviewed(verification, request)
            verification.save()  # save() also gives the user access
        self.message_user(request, f"Approved {queryset.count()} business(es).")


@admin.register(AerrandUser)
class AerrandUserAdmin(admin.ModelAdmin):
    list_display = ("full_name", "email", "business_name", "approval_status", "created_at")
    list_filter = ("approval_status",)
    search_fields = ("full_name", "email", "business_name")
    readonly_fields = ("user", "created_at", "updated_at")


@admin.register(AerrandAdmin)
class AerrandAdminAdmin(admin.ModelAdmin):
    """Admins can add other admins here. Type a plain password; it is hashed when saved."""

    list_display = ("username", "full_name", "is_active", "last_login", "created_at")
    list_filter = ("is_active",)
    search_fields = ("username", "full_name")
    fields = ("username", "password", "full_name", "is_active", "last_login", "created_at")
    readonly_fields = ("last_login", "created_at")
