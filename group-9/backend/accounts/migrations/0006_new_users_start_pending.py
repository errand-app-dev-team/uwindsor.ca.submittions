from django.db import migrations, models


class Migration(migrations.Migration):
    """New businesses start as "pending" until an admin approves their verification.

    Existing rows are not touched: users who already have access keep it.
    """

    dependencies = [
        ('accounts', '0005_verification_review_fields'),
    ]

    operations = [
        migrations.AlterField(
            model_name='aerranduser',
            name='approval_status',
            field=models.CharField(choices=[('pending', 'Pending'), ('approved', 'Approved'), ('rejected', 'Rejected')], default='pending', max_length=20),
        ),
    ]